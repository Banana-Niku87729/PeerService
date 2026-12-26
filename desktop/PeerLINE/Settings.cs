using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Win32;

namespace PeerLine;

// 端末ごとの設定。%LOCALAPPDATA%\PeerLINE\settings.txt に「名前=値」で保存する
sealed class Settings
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly string file;
    readonly Dictionary<string, string> values = new();

    public string Folder { get; }

    public Settings(string suffix)
    {
        Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PeerLINE" + suffix);
        Directory.CreateDirectory(Folder);
        file = Path.Combine(Folder, "settings.txt");
        try
        {
            foreach (var line in File.ReadAllLines(file))
            {
                var i = line.IndexOf('=');
                if (i > 0) values[line.Substring(0, i)] = line.Substring(i + 1);
            }
        }
        catch (IOException) { }
    }

    public string? this[string key]
    {
        get => values.TryGetValue(key, out var v) ? v : null;
        set
        {
            if (value == null) values.Remove(key);
            else values[key] = value;
            try { File.WriteAllLines(file, values.Select(p => p.Key + "=" + p.Value)); }
            catch (IOException) { }
        }
    }

    public bool Notify
    {
        get => this["notify"] != "off";
        set => this["notify"] = value ? "on" : "off";
    }

    public static bool AutoStart
    {
        get
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey);
            return key?.GetValue("PeerLINE") != null;
        }
        set
        {
            using var key = Registry.CurrentUser.CreateSubKey(RunKey);
            if (value) key.SetValue("PeerLINE", $"\"{System.Windows.Forms.Application.ExecutablePath}\" --tray");
            else key.DeleteValue("PeerLINE", false);
        }
    }
}
