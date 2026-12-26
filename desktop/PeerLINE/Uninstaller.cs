using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PeerLine;

static class Uninstaller
{
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\PeerLINE";

    public static void Run()
    {
        var here = Path.GetDirectoryName(Application.ExecutablePath)!;
        // セットアップで入れた場所からだけ消す(開発用のフォルダーなどを消さないため)
        using (var key = Registry.CurrentUser.OpenSubKey(UninstallKey))
        {
            if (!string.Equals(key?.GetValue("InstallLocation") as string, here, StringComparison.OrdinalIgnoreCase))
            {
                MessageBox.Show("セットアップで入れたPeerLINEではないため、アンインストールできません。", "PeerLINE");
                return;
            }
        }
        if (MessageBox.Show("PeerLINEをアンインストールしますか？\nこのパソコンのログイン情報と設定も消えます。トークはサーバーに残ります。", "PeerLINE",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;

        using (var quit = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\PeerLINE.Quit")) quit.Set();
        Thread.Sleep(2500);
        Settings.AutoStart = false;
        foreach (var folder in new[] { Environment.SpecialFolder.Programs, Environment.SpecialFolder.DesktopDirectory })
            File.Delete(Path.Combine(Environment.GetFolderPath(folder), "PeerLINE.lnk"));
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        try { Directory.Delete(new Settings("").Folder, true); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        MessageBox.Show("アンインストールしました。", "PeerLINE");
        // 動いている自分自身は消せないので、終わってから消してもらう
        Process.Start(new ProcessStartInfo("cmd.exe", $"/c timeout /t 2 /nobreak >nul & rmdir /s /q \"{here}\"") { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
    }
}
