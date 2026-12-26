using System;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace PeerLine;

static class Program
{
    public const string AppUrl = "https://rec877.com/peerline/";

    // 起動オプション
    //   --tray        ウィンドウを出さずに、通知領域で待つ(Windowsの起動時に使う)
    //   --uninstall   アンインストールする
    //   --url=...     開発用。localhost だけを受け付け、設定やログインは本番と分けて保存する
    [STAThread]
    static void Main(string[] args)
    {
        Native.SetCurrentProcessExplicitAppUserModelID("rec877.PeerLINE");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        if (args.Contains("--uninstall"))
        {
            Uninstaller.Run();
            return;
        }

        var url = new Uri(AppUrl);
        var suffix = "";
        var dev = args.FirstOrDefault(a => a.StartsWith("--url="));
        if (dev != null && Uri.TryCreate(dev.Substring(6), UriKind.Absolute, out var local) && local.IsLoopback)
        {
            url = local;
            suffix = "-dev";
        }

        // すでに動いていれば、そのウィンドウを前に出して終わる
        using var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\PeerLINE.Show" + suffix);
        using var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\PeerLINE.Quit" + suffix);
        using var single = new Mutex(true, @"Local\PeerLINE.Single" + suffix, out var first);
        if (!first)
        {
            Native.AllowSetForegroundWindow(-1);
            show.Set();
            return;
        }
        quit.Reset();

        var form = new MainForm(url, suffix, startHidden: args.Contains("--tray"));
        ThreadPool.RegisterWaitForSingleObject(show, (_, _) => form.Post(form.Open), null, -1, false);
        ThreadPool.RegisterWaitForSingleObject(quit, (_, _) => form.Post(form.Quit), null, -1, false);
        Application.Run(form);
        GC.KeepAlive(single);
    }
}
