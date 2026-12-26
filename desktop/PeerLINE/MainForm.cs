using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PeerLine;

// PeerLINEの画面(WebView2)を表示するウィンドウ。閉じても通知領域に残り、新着を知らせる
sealed class MainForm : Form
{
    static readonly string[] SignInHosts = { "eugenol.rec877.com" }; // 連携の手続きで行き来するサイト

    readonly Uri home;
    readonly Settings settings;
    readonly WebView2 view = new() { Dock = DockStyle.Fill };
    readonly NotifyIcon tray = new();
    readonly Timer retry = new() { Interval = 10_000 };
    readonly Icon appIcon;
    readonly bool startHidden;
    readonly JavaScriptSerializer json = new();
    bool shown, quitting, offline;
    string? notifiedRoom;
    IntPtr overlay;
    int unread = -1;

    public MainForm(Uri home, string suffix, bool startHidden)
    {
        this.home = home;
        this.startHidden = startHidden;
        settings = new Settings(suffix);
        using (var s = typeof(MainForm).Assembly.GetManifestResourceStream("PeerLINE.ico")!) appIcon = new Icon(s);

        Text = "PeerLINE";
        Icon = appIcon;
        AutoScaleMode = AutoScaleMode.Dpi;
        MinimumSize = new Size(400, 500);
        RestoreBounds_();
        Controls.Add(view);

        var menu = new ContextMenuStrip();
        menu.Items.Add("PeerLINEを開く", null, (_, _) => Open()).Font = new Font(menu.Font, FontStyle.Bold);
        menu.Items.Add(new ToolStripSeparator());
        var notify = new ToolStripMenuItem("新着を通知する", null, (_, _) => settings.Notify = !settings.Notify);
        var auto = new ToolStripMenuItem("Windowsの起動時に自動で開く", null, (_, _) => Settings.AutoStart = !Settings.AutoStart);
        menu.Items.Add(notify);
        menu.Items.Add(auto);
        menu.Items.Add("再読み込み", null, (_, _) => GoHome());
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("終了", null, (_, _) => Quit());
        menu.Opening += (_, _) => { notify.Checked = settings.Notify; auto.Checked = Settings.AutoStart; };

        tray.Icon = appIcon;
        tray.Text = "PeerLINE";
        tray.ContextMenuStrip = menu;
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Open(); };
        tray.BalloonTipClicked += (_, _) => { Open(); if (notifiedRoom != null) OpenRoom(notifiedRoom); };
        tray.Visible = true;

        retry.Tick += (_, _) => { if (offline) GoHome(); };
        _ = Handle; // 表示する前でも、ほかのスレッドから Post できるようにする
        _ = StartAsync();
    }

    // --tray で起動したときは、最初の表示を取りやめる
    protected override void SetVisibleCore(bool value)
    {
        if (startHidden && !shown) value = false;
        base.SetVisibleCore(value);
    }

    public void Post(Action action)
    {
        if (!IsDisposed) BeginInvoke(action);
    }

    public void Open()
    {
        shown = true;
        view.Visible = true;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = settings["max"] == "1" ? FormWindowState.Maximized : FormWindowState.Normal;
        Activate();
        Native.SetForegroundWindow(Handle);
        view.Focus();
    }

    public void Quit()
    {
        quitting = true;
        Close();
        Application.Exit();
    }

    void OpenRoom(string roomId) => view.CoreWebView2?.PostWebMessageAsJson(json.Serialize(new { t = "openRoom", roomId }));

    // ===== 画面 =====
    async Task StartAsync()
    {
        try
        {
            // 通知領域にいる間も新着を受け取れるよう、裏でも通常どおり動かす。受信音も鳴らせるようにする
            var options = new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding", "ja");
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(settings.Folder, "WebView2"), options);
            await view.EnsureCoreWebView2Async(environment);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (MessageBox.Show("表示に必要な「Microsoft Edge WebView2 ランタイム」が見つかりません。\nマイクロソフトのダウンロードページを開きますか？", "PeerLINE",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                OpenInBrowser("https://developer.microsoft.com/microsoft-edge/webview2/");
            Quit();
            return;
        }
        catch (Exception e)
        {
            MessageBox.Show("画面を開けませんでした。\n" + e.Message, "PeerLINE", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Quit();
            return;
        }

        var core = view.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        if (double.TryParse(settings["zoom"], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var zoom)) view.ZoomFactor = zoom;
        view.ZoomFactorChanged += (_, _) => settings["zoom"] = view.ZoomFactor.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);

        core.NavigationStarting += (_, e) =>
        {
            if (offline && e.Uri.StartsWith("data:") || BelongsHere(e.Uri)) return;
            e.Cancel = true;
            OpenInBrowser(e.Uri);
        };
        core.NewWindowRequested += (_, e) =>
        {
            // 添付ファイルなど、ログインが必要なものだけアプリの中で開く
            if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && SameSite(u)) return;
            e.Handled = true;
            OpenInBrowser(e.Uri);
        };
        core.NavigationCompleted += (_, e) =>
        {
            if (e.IsSuccess)
            {
                if (!offline) retry.Stop();
                return;
            }
            // HTTPのエラー(4xx・5xx)は画面が届いている。つながらなかったときだけ案内を出す
            if (e.HttpStatusCode != 0 || e.WebErrorStatus is CoreWebView2WebErrorStatus.OperationCanceled or CoreWebView2WebErrorStatus.ConnectionAborted) return;
            offline = true;
            core.NavigateToString(OfflinePage);
            retry.Start();
        };
        core.PermissionRequested += (_, e) =>
        {
            // 通話のマイクと、コピーだけを許可する(PeerLINEの画面からの求めに限る)
            var ok = Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && SameSite(u) &&
                e.PermissionKind is CoreWebView2PermissionKind.Microphone or CoreWebView2PermissionKind.ClipboardRead;
            e.State = ok ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        };
        core.WebMessageReceived += OnMessage;
        core.ProcessFailed += (_, e) =>
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Post(Restart);
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Post(GoHome);
        };
        GoHome();
    }

    void GoHome()
    {
        if (view.CoreWebView2 == null) return;
        offline = false;
        view.CoreWebView2.Navigate(home.AbsoluteUri);
    }

    void Restart()
    {
        tray.Visible = false;
        Process.Start(new ProcessStartInfo("cmd.exe", $"/c timeout /t 2 /nobreak >nul & start \"\" \"{Application.ExecutablePath}\"{(Visible ? "" : " --tray")}") { CreateNoWindow = true, UseShellExecute = false });
        Quit();
    }

    bool SameSite(Uri u) => u.Scheme == home.Scheme && u.Authority == home.Authority &&
        (u.AbsolutePath.StartsWith("/peerline") || u.AbsolutePath.StartsWith("/peerapi/"));

    bool BelongsHere(string text) => Uri.TryCreate(text, UriKind.Absolute, out var u) &&
        (SameSite(u) || u.Scheme == "https" && SignInHosts.Contains(u.Host) || text == "about:blank");

    static void OpenInBrowser(string text)
    {
        // ファイルや、ほかのアプリを起動するURLは開かない
        if (!Uri.TryCreate(text, UriKind.Absolute, out var u) || u.Scheme != "https" && u.Scheme != "http") return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { }
    }

    // ===== 画面からの連絡(public/app.js の tellShell) =====
    void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || !SameSite(source)) return;
        if (json.DeserializeObject(e.WebMessageAsJson) is not System.Collections.Generic.Dictionary<string, object?> d) return;
        string? Get(string key) => d.TryGetValue(key, out var v) ? v as string : null;
        switch (Get("t"))
        {
            case "notify":
                _ = NotifyAsync(Get("title") ?? "PeerLINE", Get("body") ?? "", Get("roomId"), Get("icon"));
                break;
            case "unread":
                SetUnread(d.TryGetValue("count", out var n) && n is int count ? count : 0);
                break;
            case "theme":
                Native.SetDarkTitle(Handle, d.TryGetValue("dark", out var dark) && dark is true);
                break;
        }
    }

    async Task NotifyAsync(string title, string body, string? roomId, string? icon)
    {
        if (!settings.Notify) return;
        if (Visible) Native.Flash(Handle);
        using var picture = await LoadAvatarAsync(icon);
        notifiedRoom = roomId;
        Native.ShowBalloon(tray, title, body.Length > 0 ? body : " ", picture);
    }

    // 送った人のアイコン。読み込めなければアプリのアイコンにする
    async Task<Bitmap> LoadAvatarAsync(string? url)
    {
        try
        {
            byte[]? bytes = null;
            if (url != null && url.StartsWith("data:image/")) bytes = Convert.FromBase64String(url.Substring(url.IndexOf(',') + 1));
            else if (url != null && Uri.TryCreate(url, UriKind.Absolute, out var u) && SameSite(u))
            {
                var jar = new CookieContainer();
                foreach (var c in await view.CoreWebView2.CookieManager.GetCookiesAsync(home.GetLeftPart(UriPartial.Authority)))
                    if (c.Name == "session") jar.Add(new Cookie(c.Name, c.Value, "/", u.Host));
                using var http = new HttpClient(new HttpClientHandler { CookieContainer = jar, AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(3), MaxResponseContentBufferSize = 3 << 20 };
                bytes = await http.GetByteArrayAsync(u);
            }
            if (bytes != null)
            {
                using var image = Image.FromStream(new MemoryStream(bytes));
                var round = new Bitmap(96, 96);
                using var g = Graphics.FromImage(round);
                using var circle = new GraphicsPath();
                circle.AddEllipse(0, 0, 95, 95);
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                using var scaled = new Bitmap(image, 96, 96);
                using var brush = new TextureBrush(scaled);
                g.FillPath(brush, circle);
                return round;
            }
        }
        catch (Exception e) { Debug.WriteLine(e); }
        using var big = new Icon(appIcon, 64, 64);
        return big.ToBitmap();
    }

    void SetUnread(int count)
    {
        if (count == unread) return;
        unread = count;
        Text = count > 0 ? $"PeerLINE ({count})" : "PeerLINE";
        tray.Text = count > 0 ? $"PeerLINE - 未読 {count}件" : "PeerLINE";
        ApplyOverlay();
    }

    // タスクバーのボタンに、未読の数を重ねる
    void ApplyOverlay()
    {
        var old = overlay;
        overlay = IntPtr.Zero;
        if (unread > 0)
        {
            using var bmp = new Bitmap(32, 32);
            using (var g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                using var red = new SolidBrush(Color.FromArgb(230, 50, 45));
                g.FillEllipse(red, 0, 0, 31, 31);
                using var font = new Font("Segoe UI", unread > 9 ? 15 : 20, FontStyle.Bold, GraphicsUnit.Pixel);
                using var center = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
                g.DrawString(unread > 99 ? "99" : unread.ToString(), font, Brushes.White, new RectangleF(0, 1, 32, 31), center);
            }
            overlay = bmp.GetHicon();
        }
        Native.SetOverlay(Handle, overlay, unread > 0 ? $"未読 {unread}件" : null);
        if (old != IntPtr.Zero) Native.DestroyIcon(old);
    }

    // ===== ウィンドウ =====
    void RestoreBounds_()
    {
        var saved = settings["bounds"]?.Split(',').Select(x => int.TryParse(x, out var n) ? n : -1).ToArray();
        if (saved?.Length == 4)
        {
            var r = new Rectangle(saved[0], saved[1], saved[2], saved[3]);
            // 外したモニターの位置に出てしまわないようにする
            if (r.Width >= 300 && r.Height >= 300 && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(Rectangle.Inflate(r, -80, -80))))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = r;
                if (settings["max"] == "1") WindowState = FormWindowState.Maximized;
                return;
            }
        }
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1100, 720);
    }

    void SaveBounds()
    {
        if (!shown) return;
        var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        settings["bounds"] = $"{r.X},{r.Y},{r.Width},{r.Height}";
        if (WindowState != FormWindowState.Minimized) settings["max"] = WindowState == FormWindowState.Maximized ? "1" : "0";
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        shown = true;
        if (unread > 0) ApplyOverlay(); // 通知領域にいる間は、タスクバーにボタンがない
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        if (Visible && unread > 0) BeginInvoke(new Action(ApplyOverlay));
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (shown && Visible) view.Visible = WindowState != FormWindowState.Minimized;
    }

    protected override void OnActivated(EventArgs e)
    {
        base.OnActivated(e);
        view.Focus();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        SaveBounds();
        if (!quitting && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            view.Visible = false; // 先に隠さないと、画面側が「見ている」扱いのままになる(既読が付いてしまう)
            Hide();
            if (settings["trayHint"] == null)
            {
                settings["trayHint"] = "1";
                notifiedRoom = null;
                using var big = new Icon(appIcon, 64, 64);
                using var picture = big.ToBitmap();
                Native.ShowBalloon(tray, "PeerLINEは動き続けています", "新着はここに通知します。やめるには、通知領域のアイコンを右クリックして「終了」を選んでください。", picture);
            }
            return;
        }
        tray.Visible = false;
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            tray.Dispose();
            retry.Dispose();
        }
        base.Dispose(disposing);
    }

    const string OfflinePage = """
        <!DOCTYPE html><html lang="ja"><meta charset="utf-8"><title>PeerLINE</title>
        <style>:root{color-scheme:light dark}body{font-family:"Segoe UI","Yu Gothic UI",sans-serif;display:grid;place-content:center;height:100vh;margin:0;text-align:center}p{color:GrayText}</style>
        <h2>PeerLINEにつながりません</h2><p>ネットワーク接続を確認してください。つながると、自動で表示します。</p></html>
        """;
}
