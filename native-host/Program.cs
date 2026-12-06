using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal static class Program
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly string AppDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YouTube Cacher");
    private static readonly string ConfigPath = Path.Combine(AppDirectory, "native-host.json");
    private static readonly string BundledYtDlp = Path.Combine(AppDirectory, "bin", "yt-dlp.exe");
    private const string FolderIdentityFile = ".youtube-cacher-folder-id";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 0 || !args[0].StartsWith("chrome-extension://", StringComparison.Ordinal)) return 2;
        try { RunAsync().GetAwaiter().GetResult(); return 0; }
        catch (Exception error) { Console.Error.WriteLine(error); return 1; }
    }

    private static async Task RunAsync()
    {
        Stream input = Console.OpenStandardInput();
        while (true)
        {
            byte[] header = await ReadExactlyOrEofAsync(input, 4);
            if (header == null) return;
            int length = BitConverter.ToInt32(header, 0);
            if (length < 1 || length > 1000000) throw new InvalidDataException("Invalid Chrome native message size.");
            byte[] bytes = await ReadExactlyOrEofAsync(input, length);
            if (bytes == null) throw new EndOfStreamException();
            object response;
            try { response = await HandleAsync(Json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes))); }
            catch (Exception error) { response = new Dictionary<string, object> { { "ok", false }, { "error", Limit(error.Message, 1000) } }; }
            await WriteMessageAsync(response);
        }
    }

    private static async Task<object> HandleAsync(Dictionary<string, object> request)
    {
        object typeValue;
        string type = request.TryGetValue("type", out typeValue) ? Convert.ToString(typeValue) : "";
        if (type == "status") return await GetStatusAsync();
        if (type == "chooseFolder") return ChooseFolder();
        if (type == "download") return await DownloadAsync(ReadVideoId(request), ReadFormat(request));
        if (type == "delete") return DeleteDownloadedVideo(ReadVideoId(request), ReadFormat(request));
        return new Dictionary<string, object> { { "ok", false }, { "error", "Unknown native downloader request." } };
    }

    private static string ReadVideoId(Dictionary<string, object> request)
    {
        object value;
        string id = request.TryGetValue("videoId", out value) ? Convert.ToString(value) : null;
        if (id == null || !Regex.IsMatch(id, "^[A-Za-z0-9_-]{11}$")) throw new InvalidDataException("The video ID is invalid.");
        return id;
    }

    private static string ReadFormat(Dictionary<string, object> request)
    {
        object value;
        if (!request.TryGetValue("format", out value) || value == null) return "video";
        string format = Convert.ToString(value).Trim().ToLowerInvariant();
        if (String.IsNullOrEmpty(format)) return "video";
        if (format != "video" && format != "audio") throw new InvalidDataException("The download format must be video or audio.");
        return format;
    }

    private static async Task<object> GetStatusAsync()
    {
        string version = await GetYtDlpVersionAsync();
        string outputDirectory = GetConfiguredOutputDirectory();
        if (String.IsNullOrWhiteSpace(outputDirectory))
        {
            return new { ok = true, version = version, outputDirectory = (string)null, folderId = (string)null, folderAccessible = false, folderError = (string)null };
        }
        if (!Directory.Exists(outputDirectory))
        {
            return new { ok = true, version = version, outputDirectory = outputDirectory, folderId = (string)null, folderAccessible = false, folderError = "The configured download folder does not exist or is inaccessible." };
        }
        try
        {
            string folderId = EnsureFolderIdentity(outputDirectory);
            return new { ok = true, version = version, outputDirectory = outputDirectory, folderId = folderId, folderAccessible = true, folderError = (string)null };
        }
        catch (Exception error)
        {
            return new { ok = true, version = version, outputDirectory = outputDirectory, folderId = (string)null, folderAccessible = false, folderError = Limit(error.Message, 400) };
        }
    }

    private static object ChooseFolder()
    {
        string selectedFolder = null;
        Exception dialogError = null;
        string current = GetConfiguredOutputDirectory();

        Thread staThread = new Thread(() =>
        {
            try
            {
                Application.EnableVisualStyles();
                try { Application.SetCompatibleTextRenderingDefault(false); }
                catch (InvalidOperationException) { /* Already initialized in this process. */ }
                using (Form owner = new Form { TopMost = true, ShowInTaskbar = false, StartPosition = FormStartPosition.CenterScreen, Width = 1, Height = 1, FormBorderStyle = FormBorderStyle.None, Opacity = 0 })
                using (FolderBrowserDialog dialog = new FolderBrowserDialog())
                {
                    dialog.Description = "Choose any writable folder for YouTube Cacher downloads and local playback.";
                    dialog.ShowNewFolderButton = true;
                    if (!String.IsNullOrWhiteSpace(current) && Directory.Exists(current)) dialog.SelectedPath = current;
                    owner.Show();
                    owner.Activate();
                    DialogResult result = dialog.ShowDialog(owner);
                    owner.Close();
                    if (result != DialogResult.OK) throw new OperationCanceledException("Folder selection was cancelled.");
                    selectedFolder = Path.GetFullPath(dialog.SelectedPath);
                }
            }
            catch (Exception error)
            {
                dialogError = error;
            }
        });
        staThread.SetApartmentState(ApartmentState.STA);
        staThread.Start();
        staThread.Join();

        if (dialogError != null) throw dialogError;
        string folderId = EnsureFolderIdentity(selectedFolder);
        return new { ok = true, outputDirectory = selectedFolder, folderId = folderId };
    }

    private static string EnsureFolderIdentity(string folder)
    {
        if (String.IsNullOrWhiteSpace(folder)) return null;
        if (!Directory.Exists(folder)) throw new DirectoryNotFoundException("The download folder does not exist: " + folder);
        string videosDirectory = Path.Combine(folder, "videos");
        Directory.CreateDirectory(videosDirectory);
        string folderId = null;
        string existingOutput = GetConfiguredOutputDirectory();
        if (String.Equals(existingOutput, folder, StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                Dictionary<string, object> config = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(ConfigPath));
                object value;
                if (config.TryGetValue("folderId", out value)) folderId = Convert.ToString(value);
            }
            catch { /* Create a fresh identity for an older or unreadable config. */ }
        }
        string marker = Path.Combine(videosDirectory, FolderIdentityFile);
        if (String.IsNullOrWhiteSpace(folderId) || !Regex.IsMatch(folderId, "^[a-fA-F0-9]{32}$"))
        {
            if (File.Exists(marker))
            {
                try
                {
                    string existingMarkerId = File.ReadAllText(marker).Trim();
                    if (Regex.IsMatch(existingMarkerId, "^[a-fA-F0-9]{32}$")) folderId = existingMarkerId;
                }
                catch { /* Fall back to generating a new folderId. */ }
            }
        }
        if (String.IsNullOrWhiteSpace(folderId) || !Regex.IsMatch(folderId, "^[a-fA-F0-9]{32}$")) folderId = Guid.NewGuid().ToString("N");
        if (!File.Exists(marker) || !String.Equals(File.ReadAllText(marker).Trim(), folderId, StringComparison.Ordinal))
        {
            if (File.Exists(marker))
            {
                try { File.SetAttributes(marker, FileAttributes.Normal); }
                catch { /* Ignore if attributes cannot be cleared. */ }
            }
            File.WriteAllText(marker, folderId, new UTF8Encoding(false));
        }
        try { File.SetAttributes(marker, File.GetAttributes(marker) | FileAttributes.Hidden); }
        catch { /* Marker visibility is cosmetic; folder verification only needs read access. */ }
        Directory.CreateDirectory(AppDirectory);
        File.WriteAllText(ConfigPath, Json.Serialize(new { outputDirectory = folder, folderId = folderId }), new UTF8Encoding(false));
        return folderId;
    }

    private static async Task<object> DownloadAsync(string videoId, string format)
    {
        string outputDirectory = GetConfiguredOutputDirectory();
        if (String.IsNullOrEmpty(outputDirectory)) throw new InvalidOperationException("Choose the native downloader folder in the extension dashboard first.");
        EnsureFolderIdentity(outputDirectory);
        string videosDirectory = Path.GetFullPath(Path.Combine(outputDirectory, "videos"));
        Directory.CreateDirectory(videosDirectory);

        using (await AcquireDownloadLockAsync(videosDirectory, videoId, format))
        {
            string existing = FindExisting(videosDirectory, videoId, format);
            if (existing != null) return FileResult(videoId, existing, format);
            string executable = await ResolveYtDlpAsync();
            bool isAudio = format == "audio";
            string template = Path.Combine(videosDirectory, videoId + (isAudio ? "-audio.%(ext)s" : ".%(ext)s"));
            string formatSelector = isAudio ? "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio" : "best[ext=mp4]/best[ext=webm]/best";
            string[] arguments = { "--no-playlist", "--no-overwrites", "--no-progress", "--restrict-filenames", "--file-access-retries", "10", "--format", formatSelector, "--output", template, "--print", "after_move:filepath", "https://www.youtube.com/watch?v=" + videoId };
            ProcessStartInfo start = CreateYtDlpStartInfo(executable, arguments, videosDirectory);
            ProcessResult result = await RunYtDlpAsync(start);
            if (result.ExitCode != 0 && (result.Error.IndexOf("challenge", StringComparison.OrdinalIgnoreCase) >= 0 || result.Error.IndexOf("[jsc]", StringComparison.OrdinalIgnoreCase) >= 0 || result.Error.IndexOf("deno", StringComparison.OrdinalIgnoreCase) >= 0))
            {
                executable = await DownloadLatestYtDlpAsync();
                start = CreateYtDlpStartInfo(executable, arguments, videosDirectory);
                result = await RunYtDlpAsync(start);
            }
            if (result.ExitCode != 0)
            {
                if (IsSharingViolation(result.Error))
                {
                    throw new IOException("The " + format + " file could not be finalized because it is locked by another process (WinError 32). Close any local player or program using the file and retry; partial files were preserved.");
                }
                throw new InvalidOperationException(String.IsNullOrWhiteSpace(result.Error) ? "yt-dlp exited with code " + result.ExitCode + "." : Limit(result.Error.Trim(), 900));
            }
            string path = result.Output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries).Select(line => line.Trim()).LastOrDefault(candidate => File.Exists(candidate) && new FileInfo(candidate).Length > 0);
            if (path == null) path = FindExisting(videosDirectory, videoId, format);
            if (path == null) throw new IOException("yt-dlp completed but no " + format + " file was found.");
            return FileResult(videoId, path, format);
        }
    }

    private static ProcessStartInfo CreateYtDlpStartInfo(string executable, string[] arguments, string workingDirectory)
    {
        return new ProcessStartInfo(executable, String.Join(" ", arguments.Select(QuoteArgument).ToArray()))
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            WorkingDirectory = workingDirectory
        };
    }

    private static bool IsSharingViolation(string error)
    {
        if (String.IsNullOrWhiteSpace(error)) return false;
        return error.IndexOf("WinError 32", StringComparison.OrdinalIgnoreCase) >= 0
            || error.IndexOf("being used by another process", StringComparison.OrdinalIgnoreCase) >= 0;
    }

    private static async Task<FileStream> AcquireDownloadLockAsync(string videosDirectory, string videoId, string format)
    {
        string locksDir = Path.Combine(AppDirectory, "locks");
        Directory.CreateDirectory(locksDir);
        string key = videosDirectory.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).ToLowerInvariant() + "|" + videoId + "|" + format;
        byte[] hashBytes;
        using (SHA256 sha = SHA256.Create())
        {
            hashBytes = sha.ComputeHash(Encoding.UTF8.GetBytes(key));
        }
        string hash = BitConverter.ToString(hashBytes).Replace("-", "").Substring(0, 24).ToLowerInvariant();
        string lockPath = Path.Combine(locksDir, hash + ".lock");
        Stopwatch waited = Stopwatch.StartNew();
        while (true)
        {
            try
            {
                return new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1, FileOptions.DeleteOnClose);
            }
            catch (IOException)
            {
                if (waited.Elapsed > TimeSpan.FromMinutes(15))
                {
                    throw new IOException("Timed out waiting for another " + format + " download of " + videoId + " to finish.");
                }
            }
            await Task.Delay(250);
        }
    }

    private static async Task<ProcessResult> RunYtDlpAsync(ProcessStartInfo start)
    {
        using (Process process = Process.Start(start))
        {
            if (process == null) throw new InvalidOperationException("Could not start yt-dlp.");
            Task<string> stdout = process.StandardOutput.ReadToEndAsync();
            Task<string> stderr = process.StandardError.ReadToEndAsync();
            await Task.Run(() => process.WaitForExit());
            return new ProcessResult { ExitCode = process.ExitCode, Output = await stdout, Error = await stderr };
        }
    }

    private static object FileResult(string videoId, string path, string format)
    {
        FileInfo file = new FileInfo(path);
        if (!file.Exists || file.Length <= 0) throw new IOException("yt-dlp produced an empty " + format + " file.");
        string extension = file.Extension.TrimStart('.').ToLowerInvariant();
        string[] allowed = format == "audio" ? new[] { "m4a", "webm", "mp3", "ogg", "opus" } : new[] { "mp4", "webm", "m4v" };
        if (!allowed.Contains(extension)) throw new InvalidDataException("yt-dlp produced a file format the local player does not support.");
        string expectedPrefix = videoId + (format == "audio" ? "-audio." : ".");
        if (!file.Name.Equals(expectedPrefix + extension, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidDataException("yt-dlp produced an unexpected " + format + " filename: " + file.Name);
        }
        string root = Path.GetFullPath(Path.Combine(GetConfiguredOutputDirectory(), "videos")) + Path.DirectorySeparatorChar;
        if (!file.FullName.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("The resulting file was outside the configured library folder.");
        return new { ok = true, videoId = videoId, fileName = expectedPrefix + extension, extension = extension, sizeBytes = file.Length, format = format };
    }

    private static string FindExisting(string folder, string videoId, string format)
    {
        bool isAudio = format == "audio";
        string[] extensions = isAudio ? new[] { "m4a", "webm", "mp3", "ogg", "opus" } : new[] { "mp4", "webm", "m4v" };
        string prefix = isAudio ? videoId + "-audio." : videoId + ".";
        foreach (string extension in extensions)
        {
            string candidate = Path.Combine(folder, prefix + extension);
            if (File.Exists(candidate) && new FileInfo(candidate).Length > 0) return candidate;
        }
        return null;
    }

    private static object DeleteDownloadedVideo(string videoId, string format)
    {
        string outputDirectory = GetConfiguredOutputDirectory();
        if (String.IsNullOrEmpty(outputDirectory)) return new { ok = true };
        string folder = Path.GetFullPath(Path.Combine(outputDirectory, "videos"));
        string existing = FindExisting(folder, videoId, format);
        if (existing != null) File.Delete(existing);
        return new { ok = true };
    }

    private static async Task<string> ResolveYtDlpAsync()
    {
        if (File.Exists(BundledYtDlp)) return BundledYtDlp;
        string[] paths = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(new[] { Path.PathSeparator }, StringSplitOptions.RemoveEmptyEntries);
        string installed = paths.Select(path => Path.Combine(path.Trim('"'), "yt-dlp.exe")).FirstOrDefault(File.Exists);
        if (installed != null) return installed;
        Directory.CreateDirectory(Path.GetDirectoryName(BundledYtDlp));
        string temporary = BundledYtDlp + ".download";
        return await DownloadLatestYtDlpAsync();
    }

    private static async Task<string> DownloadLatestYtDlpAsync()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(BundledYtDlp));
        string temporary = BundledYtDlp + ".download";
        try
        {
            // .NET Framework may otherwise negotiate obsolete TLS defaults on older Windows installs.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            using (HttpClient client = new HttpClient())
            {
                client.Timeout = TimeSpan.FromMinutes(5);
                client.DefaultRequestHeaders.UserAgent.ParseAdd("YouTube-Cacher-Native-Host/0.2");
                using (HttpResponseMessage response = await client.GetAsync("https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe", HttpCompletionOption.ResponseHeadersRead))
                {
                    response.EnsureSuccessStatusCode();
                    using (Stream source = await response.Content.ReadAsStreamAsync())
                    using (FileStream destination = File.Create(temporary))
                        await source.CopyToAsync(destination);
                }
            }
            if (File.Exists(BundledYtDlp)) File.Delete(BundledYtDlp);
            File.Move(temporary, BundledYtDlp);
            return BundledYtDlp;
        }
        catch (Exception error)
        {
            if (File.Exists(temporary)) File.Delete(temporary);
            string detail = error.InnerException == null ? error.Message : error.Message + " Details: " + error.InnerException.Message;
            throw new IOException("Could not download yt-dlp from the official GitHub release. " + detail, error);
        }
    }

    private static async Task<string> GetYtDlpVersionAsync()
    {
        string executable = File.Exists(BundledYtDlp) ? BundledYtDlp : null;
        string[] paths = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(new[] { Path.PathSeparator }, StringSplitOptions.RemoveEmptyEntries);
        if (executable == null) executable = paths.Select(path => Path.Combine(path.Trim('"'), "yt-dlp.exe")).FirstOrDefault(File.Exists);
        if (executable == null) return null;
        try
        {
            ProcessStartInfo start = new ProcessStartInfo(executable, "--version") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
            using (Process process = Process.Start(start))
            {
                string output = await process.StandardOutput.ReadToEndAsync();
                await Task.Run(() => process.WaitForExit());
                return process.ExitCode == 0 ? output.Trim() : "installed";
            }
        }
        catch { return "installed"; }
    }

    private static string GetConfiguredOutputDirectory()
    {
        try
        {
            Dictionary<string, object> config = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(ConfigPath));
            object value;
            string path = config.TryGetValue("outputDirectory", out value) ? Convert.ToString(value) : null;
            return !String.IsNullOrWhiteSpace(path) ? Path.GetFullPath(path) : null;
        }
        catch { return null; }
    }

    private static string QuoteArgument(string value)
    {
        if (value.Length > 0 && value.All(character => !Char.IsWhiteSpace(character) && character != '"')) return value;
        StringBuilder result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in value)
        {
            if (character == '\\') { slashes++; continue; }
            if (character == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            result.Append(character);
            slashes = 0;
        }
        result.Append('\\', slashes * 2).Append('"');
        return result.ToString();
    }

    private static async Task<byte[]> ReadExactlyOrEofAsync(Stream input, int count)
    {
        byte[] buffer = new byte[count];
        int offset = 0;
        while (offset < count)
        {
            int read = await input.ReadAsync(buffer, offset, count - offset);
            if (read == 0)
            {
                if (offset == 0) return null;
                throw new EndOfStreamException();
            }
            offset += read;
        }
        return buffer;
    }

    private static async Task WriteMessageAsync(object response)
    {
        byte[] payload = Encoding.UTF8.GetBytes(Json.Serialize(response));
        if (payload.Length > 1000000) throw new InvalidDataException("Native response exceeded Chrome's message size limit.");
        Stream output = Console.OpenStandardOutput();
        byte[] length = BitConverter.GetBytes(payload.Length);
        await output.WriteAsync(length, 0, length.Length);
        await output.WriteAsync(payload, 0, payload.Length);
        await output.FlushAsync();
    }

    private static string Limit(string value, int length) { return value.Length <= length ? value : value.Substring(0, length); }

    private sealed class ProcessResult
    {
        public int ExitCode;
        public string Output;
        public string Error;
    }
}
