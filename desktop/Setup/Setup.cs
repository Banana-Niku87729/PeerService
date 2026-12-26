using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PeerLine.Setup;

// 管理者の許可なしで、今のユーザーにだけ入れる
static class Setup
{
    static readonly string Target = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "PeerLINE");
    static string Exe => Path.Combine(Target, "PeerLINE.exe");

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (args.Length > 0 && args[0] == "--quiet")
        {
            Install(desktop: false, autoStart: false);
            return;
        }

        var font = new Font("Yu Gothic UI", 10);
        var form = new Form
        {
            Text = "PeerLINE セットアップ", Font = font, AutoScaleMode = AutoScaleMode.Dpi, AutoScaleDimensions = new SizeF(96, 96), ClientSize = new Size(400, 230),
            FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, StartPosition = FormStartPosition.CenterScreen,
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), BackColor = Color.White,
        };
        var title = new Label { Text = "PeerLINE", Font = new Font("Yu Gothic UI", 18, FontStyle.Bold), ForeColor = Color.FromArgb(6, 160, 70), Bounds = new Rectangle(24, 18, 350, 40) };
        var note = new Label { Text = "このパソコンにPeerLINEを入れます。", Bounds = new Rectangle(26, 62, 350, 26) };
        var desktop = new CheckBox { Text = "デスクトップにアイコンを作る", Checked = true, Bounds = new Rectangle(28, 96, 350, 26) };
        var auto = new CheckBox { Text = "Windowsの起動時に自動で開く（新着を通知）", Checked = true, Bounds = new Rectangle(28, 124, 350, 26) };
        var ok = new Button { Text = "インストール", FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(6, 160, 70), ForeColor = Color.White, Bounds = new Rectangle(236, 174, 140, 38) };
        ok.FlatAppearance.BorderSize = 0;
        ok.Click += async (_, _) =>
        {
            ok.Enabled = desktop.Enabled = auto.Enabled = false;
            note.Text = "インストールしています…";
            try
            {
                await Task.Run(() => Install(desktop.Checked, auto.Checked));
                Process.Start(new ProcessStartInfo(Exe) { UseShellExecute = true });
                form.Close();
            }
            catch (Exception e)
            {
                note.Text = "インストールできませんでした。";
                MessageBox.Show(form, e.Message + "\n\nPeerLINEを終了してから、もう一度お試しください。", "PeerLINE", MessageBoxButtons.OK, MessageBoxIcon.Error);
                ok.Enabled = desktop.Enabled = auto.Enabled = true;
            }
        };
        form.Controls.AddRange(new Control[] { title, note, desktop, auto, ok });
        form.AcceptButton = ok;
        Application.Run(form);
    }

    static void Install(bool desktop, bool autoStart)
    {
        // 動いていれば終了してもらう
        if (EventWaitHandle.TryOpenExisting(@"Local\PeerLINE.Quit", out var quit))
        {
            quit.Set();
            quit.Dispose();
            Thread.Sleep(3000);
        }
        Directory.CreateDirectory(Target);
        using (var zip = new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")!))
            foreach (var entry in zip.Entries)
            {
                if (entry.Name == "") continue;
                var path = Path.Combine(Target, entry.FullName.Replace('\\', '/').Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                using var from = entry.Open();
                using var to = File.Create(path);
                from.CopyTo(to);
            }

        Shortcut(Environment.SpecialFolder.Programs);
        if (desktop) Shortcut(Environment.SpecialFolder.DesktopDirectory);
        if (autoStart)
            using (var run = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                run.SetValue("PeerLINE", $"\"{Exe}\" --tray");

        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PeerLINE");
        key.SetValue("DisplayName", "PeerLINE");
        key.SetValue("DisplayVersion", FileVersionInfo.GetVersionInfo(Exe).FileVersion ?? "");
        key.SetValue("Publisher", "rec877");
        key.SetValue("DisplayIcon", Exe);
        key.SetValue("InstallLocation", Target);
        key.SetValue("UninstallString", $"\"{Exe}\" --uninstall");
        key.SetValue("NoModify", 1);
        key.SetValue("NoRepair", 1);
    }

    static void Shortcut(Environment.SpecialFolder folder)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"))!;
        dynamic link = shell.CreateShortcut(Path.Combine(Environment.GetFolderPath(folder), "PeerLINE.lnk"));
        link.TargetPath = Exe;
        link.WorkingDirectory = Target;
        link.Description = "PeerLINE";
        link.Save();
    }
}
