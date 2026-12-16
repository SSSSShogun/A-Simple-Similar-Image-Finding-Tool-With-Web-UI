using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

[assembly: System.Reflection.AssemblyTitle("A Simple Similar Image Finding Tool")]
[assembly: System.Reflection.AssemblyDescription("Outer launcher for the portable application")]
[assembly: System.Reflection.AssemblyProduct("A Simple Similar Image Finding Tool")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace Assift.Launcher
{
    internal sealed class LaunchEnvironment
    {
        public string UserData;
        public string Temp;
        public string State;
    }

    internal sealed class ParsedArguments
    {
        public readonly List<string> Remaining = new List<string>();
        public bool NoSandbox;
        public string UserDataDir;
    }

    internal sealed class LaunchResult
    {
        public int ExitCode;
        public bool FailedBeforeReady;
    }

    internal static class Program
    {
        private const string PortablePrefix = "ASSIFT-";
        private const string PortableSuffix = "-portable.exe";
        private const string StateFileName = "launcher-state.txt";
        private const int ObservationTimeoutMs = 15000;
        private const int PollIntervalMs = 100;
        private const string ModeStandard = "standard";
        private const string ModeNoSandbox = "no-sandbox";
        private static string programDirectory;

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeFileHandle CreateFile(
            string fileName,
            uint desiredAccess,
            uint shareMode,
            IntPtr securityAttributes,
            uint creationDisposition,
            uint flagsAndAttributes,
            IntPtr templateFile);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetFinalPathNameByHandle(
            SafeFileHandle file,
            StringBuilder path,
            uint pathLength,
            uint flags);

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                return Run(args);
            }
            catch (Exception error)
            {
                ShowError(error.Message);
                return 1;
            }
        }

        private static int Run(string[] args)
        {
            string launcherPath = System.Reflection.Assembly.GetExecutingAssembly().Location;
            string launcherDirectory = Path.GetDirectoryName(launcherPath);
            programDirectory = ResolveCanonicalPath(launcherDirectory);
            string payloadPath = FindPortablePayload(launcherDirectory);
            if (!File.Exists(payloadPath))
            {
                throw new InvalidOperationException(
                    "找不到便携应用：\n" + payloadPath
                    + "\n\n请将 ASSIFT-Optional-Launcher.exe 与 ASSIFT-<版本>-portable.exe 放在同一目录。");
            }

            ParsedArguments parsed = ParseArguments(args);
            if (parsed.UserDataDir != null)
            {
                try
                {
                    parsed.UserDataDir = Path.GetFullPath(parsed.UserDataDir);
                }
                catch (Exception)
                {
                    throw new InvalidOperationException("--user-data-dir 必须是有效的绝对目录路径。");
                }
            }

            LaunchEnvironment environment = SelectEnvironment(launcherDirectory, parsed.UserDataDir);
            FileInfo payload = new FileInfo(payloadPath);
            string stateKey = Path.GetFileName(payloadPath) + "|" + payload.Length + "|" + payload.LastWriteTimeUtc.Ticks;
            string statePath = Path.Combine(environment.State, StateFileName);
            string rememberedMode = ReadState(statePath, stateKey);
            bool noSandbox = parsed.NoSandbox || rememberedMode == ModeNoSandbox;

            if (noSandbox)
            {
                LaunchResult fallback = Launch(payloadPath, parsed, environment, statePath, stateKey, true);
                if (fallback.FailedBeforeReady)
                {
                    ShowError(
                        "应用在就绪前异常退出（退出代码 " + FormatExitCode(fallback.ExitCode) + "）。"
                        + "\n已尝试无沙箱模式，仍无法启动。");
                }
                return fallback.ExitCode;
            }

            LaunchResult standard = Launch(payloadPath, parsed, environment, statePath, stateKey, false);
            if (!standard.FailedBeforeReady)
            {
                return standard.ExitCode;
            }

            // 只有启动阶段（尚未收到应用就绪信号）的异常退出才触发回退。
            LaunchResult retry = Launch(payloadPath, parsed, environment, statePath, stateKey, true);
            if (retry.FailedBeforeReady)
            {
                ShowError(
                    "应用在启动阶段异常退出。"
                    + "\n普通模式退出代码：" + FormatExitCode(standard.ExitCode)
                    + "\n无沙箱模式退出代码：" + FormatExitCode(retry.ExitCode));
            }
            return retry.ExitCode;
        }

        // 可选启动器直接守候同目录的便携应用；有多个版本时优先最新版本号，
        // 无法解析版本号时使用最近修改的文件。
        private static string FindPortablePayload(string directory)
        {
            string[] candidates = Directory.GetFiles(
                directory,
                PortablePrefix + "*" + PortableSuffix);
            string selected = null;
            Version selectedVersion = null;
            DateTime selectedTime = DateTime.MinValue;
            foreach (string candidate in candidates)
            {
                string fileName = Path.GetFileName(candidate);
                string versionText = fileName.Substring(
                    PortablePrefix.Length,
                    fileName.Length - PortablePrefix.Length - PortableSuffix.Length);
                Version parsedVersion = null;
                Version.TryParse(versionText, out parsedVersion);
                DateTime modified = File.GetLastWriteTimeUtc(candidate);
                bool better = selected == null
                    || (parsedVersion != null && (selectedVersion == null || parsedVersion > selectedVersion))
                    || (parsedVersion != null && selectedVersion != null
                        && parsedVersion == selectedVersion && modified > selectedTime)
                    || (parsedVersion == null && selectedVersion == null && modified > selectedTime);
                if (better)
                {
                    selected = candidate;
                    selectedVersion = parsedVersion;
                    selectedTime = modified;
                }
            }
            return selected ?? Path.Combine(
                directory,
                PortablePrefix + "版本" + PortableSuffix);
        }

        private static ParsedArguments ParseArguments(string[] args)
        {
            ParsedArguments parsed = new ParsedArguments();
            for (int index = 0; index < args.Length; index++)
            {
                string argument = args[index];
                if (string.Equals(argument, "--no-sandbox", StringComparison.OrdinalIgnoreCase))
                {
                    parsed.NoSandbox = true;
                    continue;
                }

                const string userDataPrefix = "--user-data-dir=";
                if (argument.StartsWith(userDataPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    string value = argument.Substring(userDataPrefix.Length);
                    if (value.Length == 0)
                    {
                        throw new InvalidOperationException("--user-data-dir 不能为空。");
                    }
                    parsed.UserDataDir = value;
                    continue;
                }

                if (string.Equals(argument, "--user-data-dir", StringComparison.OrdinalIgnoreCase))
                {
                    if (index + 1 >= args.Length || args[index + 1].Length == 0)
                    {
                        throw new InvalidOperationException("--user-data-dir 缺少目录路径。");
                    }
                    parsed.UserDataDir = args[++index];
                    continue;
                }

                parsed.Remaining.Add(argument);
            }
            return parsed;
        }

        private static LaunchEnvironment SelectEnvironment(string launcherDirectory, string explicitUserData)
        {
            string appData = Environment.GetEnvironmentVariable("APPDATA");
            string localAppData = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            string systemTemp = Environment.GetEnvironmentVariable("TEMP");
            if (string.IsNullOrEmpty(systemTemp))
            {
                systemTemp = Environment.GetEnvironmentVariable("TMP");
            }

            if (explicitUserData != null && !IsWritableDirectory(explicitUserData))
            {
                throw new InvalidOperationException(
                    "无法使用 --user-data-dir 指定的目录：\n" + explicitUserData
                    + "\n\n不能使用程序所在目录或其子目录，且该目录必须由当前用户写入。");
            }

            if (!string.IsNullOrEmpty(appData))
            {
                LaunchEnvironment regular = new LaunchEnvironment();
                regular.UserData = explicitUserData
                    ?? Path.Combine(appData, "ASSIFT");
                regular.Temp = systemTemp;
                if (!string.IsNullOrEmpty(localAppData))
                {
                    regular.State = Path.Combine(localAppData, "ASSIFT");
                }
                if (TryEnvironment(regular, explicitUserData != null))
                {
                    return regular;
                }
            }

            if (!string.IsNullOrEmpty(localAppData))
            {
                string baseDirectory = Path.Combine(localAppData, "ASSIFT");
                LaunchEnvironment local = new LaunchEnvironment();
                local.UserData = explicitUserData ?? Path.Combine(baseDirectory, "user-data");
                local.Temp = Path.Combine(baseDirectory, "temp");
                local.State = Path.Combine(baseDirectory, "state");
                if (TryEnvironment(local, explicitUserData != null))
                {
                    return local;
                }
            }

            if (!string.IsNullOrEmpty(systemTemp))
            {
                string baseDirectory = Path.Combine(systemTemp, "ASSIFT-runtime");
                LaunchEnvironment temporary = new LaunchEnvironment();
                temporary.UserData = explicitUserData ?? Path.Combine(baseDirectory, "user-data");
                temporary.Temp = Path.Combine(baseDirectory, "temp");
                temporary.State = Path.Combine(baseDirectory, "state");
                if (TryEnvironment(temporary, explicitUserData != null))
                {
                    return temporary;
                }
            }

            throw new InvalidOperationException(
                "找不到同时可写的普通用户数据、临时目录和启动状态目录。"
                + "\n程序不会在 exe 同级创建 user-data、temp 或任何其他运行时文件。"
                + "\n请检查当前用户配置目录（APPDATA/LOCALAPPDATA）和系统临时目录（TEMP/TMP）的访问与写入权限。");
        }

        private static bool TryEnvironment(LaunchEnvironment environment, bool userDataWasChecked)
        {
            if (string.IsNullOrEmpty(environment.UserData)
                || string.IsNullOrEmpty(environment.Temp)
                || string.IsNullOrEmpty(environment.State))
            {
                return false;
            }
            if (!userDataWasChecked && !IsWritableDirectory(environment.UserData))
            {
                return false;
            }
            return IsWritableDirectory(environment.Temp) && IsWritableDirectory(environment.State);
        }

        private static bool IsWritableDirectory(string directory)
        {
            if (string.IsNullOrEmpty(directory)
                || IsSameOrInsideProgramDirectory(directory))
            {
                return false;
            }
            string probePath = Path.Combine(
                directory,
                "ASSIFT-write-probe-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                Directory.CreateDirectory(directory);
                using (FileStream stream = new FileStream(
                    probePath,
                    FileMode.CreateNew,
                    FileAccess.Write,
                    FileShare.None))
                {
                    byte[] sample = Encoding.ASCII.GetBytes("ASSIFT");
                    stream.Write(sample, 0, sample.Length);
                    stream.Flush(true);
                }
                File.Delete(probePath);
                return true;
            }
            catch (Exception)
            {
                try
                {
                    if (File.Exists(probePath))
                    {
                        File.Delete(probePath);
                    }
                }
                catch (Exception)
                {
                }
                return false;
            }
        }

        private static bool IsSameOrInsideProgramDirectory(string candidate)
        {
            string canonicalCandidate = ResolveCanonicalPath(candidate);
            string canonicalProgram = programDirectory ?? ResolveCanonicalPath(AppDomain.CurrentDomain.BaseDirectory);
            if (string.Equals(canonicalCandidate, canonicalProgram, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            string prefix = canonicalProgram.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                + Path.DirectorySeparatorChar;
            return canonicalCandidate.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }

        // 解析最近一个已存在祖先的真实位置，再拼回尚未创建的尾部。
        // 这样普通路径中的 ..、目录联接或符号链接不能把候选目录引到程序目录内。
        private static string ResolveCanonicalPath(string pathValue)
        {
            string fullPath = Path.GetFullPath(pathValue);
            string existing = fullPath;
            List<string> suffixParts = new List<string>();
            while (!Directory.Exists(existing) && !File.Exists(existing))
            {
                string parent = Path.GetDirectoryName(existing);
                if (string.IsNullOrEmpty(parent) || string.Equals(parent, existing, StringComparison.OrdinalIgnoreCase))
                {
                    break;
                }
                suffixParts.Add(Path.GetFileName(existing));
                existing = parent;
            }

            string resolved = GetFinalPath(existing);
            for (int index = suffixParts.Count - 1; index >= 0; index--)
            {
                resolved = Path.Combine(resolved, suffixParts[index]);
            }
            return Path.GetFullPath(resolved).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        }

        private static string GetFinalPath(string existingPath)
        {
            const uint fileReadAttributes = 0x80;
            const uint shareAll = 0x7;
            const uint openExisting = 3;
            const uint backupSemantics = 0x02000000;
            try
            {
                using (SafeFileHandle handle = CreateFile(
                    existingPath,
                    fileReadAttributes,
                    shareAll,
                    IntPtr.Zero,
                    openExisting,
                    backupSemantics,
                    IntPtr.Zero))
                {
                    if (handle.IsInvalid)
                    {
                        return Path.GetFullPath(existingPath);
                    }
                    StringBuilder buffer = new StringBuilder(1024);
                    uint length = GetFinalPathNameByHandle(handle, buffer, (uint)buffer.Capacity, 0);
                    if (length == 0 || length >= buffer.Capacity)
                    {
                        return Path.GetFullPath(existingPath);
                    }
                    string resolved = buffer.ToString();
                    if (resolved.StartsWith(@"\\?\UNC\", StringComparison.OrdinalIgnoreCase))
                    {
                        return @"\\" + resolved.Substring(8);
                    }
                    if (resolved.StartsWith(@"\\?\", StringComparison.Ordinal))
                    {
                        return resolved.Substring(4);
                    }
                    return resolved;
                }
            }
            catch (Exception)
            {
                return Path.GetFullPath(existingPath);
            }
        }

        private static LaunchResult Launch(
            string payloadPath,
            ParsedArguments parsed,
            LaunchEnvironment environment,
            string statePath,
            string stateKey,
            bool noSandbox)
        {
            string token = RandomToken();
            string sessionDirectory = Path.Combine(
                environment.Temp,
                "ASSIFT-launch-" + Guid.NewGuid().ToString("N"));
            string readyPath = Path.Combine(sessionDirectory, "ready.txt");
            Directory.CreateDirectory(sessionDirectory);

            try
            {
                ProcessStartInfo startInfo = new ProcessStartInfo(payloadPath);
                startInfo.UseShellExecute = false;
                startInfo.WorkingDirectory = Path.GetDirectoryName(payloadPath);
                startInfo.Arguments = BuildArguments(parsed, environment.UserData, noSandbox);
                startInfo.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                startInfo.EnvironmentVariables["TEMP"] = environment.Temp;
                startInfo.EnvironmentVariables["TMP"] = environment.Temp;
                startInfo.EnvironmentVariables["ASSIFT_LAUNCHER_READY_FILE"] = readyPath;
                startInfo.EnvironmentVariables["ASSIFT_LAUNCHER_TOKEN"] = token;

                Stopwatch elapsed = Stopwatch.StartNew();
                using (Process child = Process.Start(startInfo))
                {
                    if (child == null)
                    {
                        throw new InvalidOperationException("无法创建应用进程。");
                    }

                    while (elapsed.ElapsedMilliseconds < ObservationTimeoutMs)
                    {
                        if (ReadySignalMatches(readyPath, token))
                        {
                            RememberSuccessfulMode(statePath, stateKey, noSandbox);
                            child.WaitForExit();
                            return ExitResult(child.ExitCode, false);
                        }

                        if (child.WaitForExit(PollIntervalMs))
                        {
                            if (ReadySignalMatches(readyPath, token))
                            {
                                RememberSuccessfulMode(statePath, stateKey, noSandbox);
                                return ExitResult(child.ExitCode, false);
                            }
                            bool failedBeforeReady = child.ExitCode != 0;
                            return ExitResult(child.ExitCode, failedBeforeReady);
                        }
                    }

                    // 进程持续存活但未上报就绪时不打断用户；记住该模式，下次免探测。
                    RememberSuccessfulMode(statePath, stateKey, noSandbox);
                    child.WaitForExit();
                    return ExitResult(child.ExitCode, false);
                }
            }
            finally
            {
                try
                {
                    if (Directory.Exists(sessionDirectory))
                    {
                        Directory.Delete(sessionDirectory, true);
                    }
                }
                catch (Exception)
                {
                }
            }
        }

        private static string BuildArguments(ParsedArguments parsed, string userData, bool noSandbox)
        {
            List<string> arguments = new List<string>(parsed.Remaining);
            if (noSandbox)
            {
                arguments.Add("--no-sandbox");
            }
            arguments.Add("--user-data-dir=" + userData);

            StringBuilder commandLine = new StringBuilder();
            for (int index = 0; index < arguments.Count; index++)
            {
                if (index > 0)
                {
                    commandLine.Append(' ');
                }
                commandLine.Append(QuoteArgument(arguments[index]));
            }
            return commandLine.ToString();
        }

        private static string QuoteArgument(string argument)
        {
            if (argument.Length > 0
                && argument.IndexOfAny(new char[] { ' ', '\t', '\n', '\v', '"' }) < 0)
            {
                return argument;
            }

            StringBuilder quoted = new StringBuilder();
            quoted.Append('"');
            int backslashes = 0;
            for (int index = 0; index < argument.Length; index++)
            {
                char character = argument[index];
                if (character == '\\')
                {
                    backslashes++;
                    continue;
                }
                if (character == '"')
                {
                    quoted.Append('\\', backslashes * 2 + 1);
                    quoted.Append('"');
                    backslashes = 0;
                    continue;
                }
                quoted.Append('\\', backslashes);
                backslashes = 0;
                quoted.Append(character);
            }
            quoted.Append('\\', backslashes * 2);
            quoted.Append('"');
            return quoted.ToString();
        }

        private static string RandomToken()
        {
            byte[] bytes = new byte[32];
            using (RNGCryptoServiceProvider random = new RNGCryptoServiceProvider())
            {
                random.GetBytes(bytes);
            }
            StringBuilder token = new StringBuilder(bytes.Length * 2);
            for (int index = 0; index < bytes.Length; index++)
            {
                token.Append(bytes[index].ToString("x2"));
            }
            return token.ToString();
        }

        private static bool ReadySignalMatches(string path, string token)
        {
            try
            {
                return File.Exists(path)
                    && string.Equals(File.ReadAllText(path, Encoding.UTF8).Trim(), token, StringComparison.Ordinal);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static string ReadState(string path, string expectedKey)
        {
            try
            {
                if (!File.Exists(path))
                {
                    return null;
                }
                string[] lines = File.ReadAllLines(path, Encoding.UTF8);
                if (lines.Length != 2 || !string.Equals(lines[0], expectedKey, StringComparison.Ordinal))
                {
                    return null;
                }
                return lines[1] == ModeStandard || lines[1] == ModeNoSandbox ? lines[1] : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        private static void RememberSuccessfulMode(string path, string stateKey, bool noSandbox)
        {
            string temporaryPath = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                string contents = stateKey + "\r\n" + (noSandbox ? ModeNoSandbox : ModeStandard) + "\r\n";
                File.WriteAllText(temporaryPath, contents, new UTF8Encoding(false));
                if (File.Exists(path))
                {
                    File.Delete(path);
                }
                File.Move(temporaryPath, path);
            }
            catch (Exception)
            {
                // 状态无法落盘不影响本次启动；下次重新探测即可。
                try
                {
                    if (File.Exists(temporaryPath))
                    {
                        File.Delete(temporaryPath);
                    }
                }
                catch (Exception)
                {
                }
            }
        }

        private static LaunchResult ExitResult(int exitCode, bool failedBeforeReady)
        {
            LaunchResult result = new LaunchResult();
            result.ExitCode = exitCode;
            result.FailedBeforeReady = failedBeforeReady;
            return result;
        }

        private static string FormatExitCode(int exitCode)
        {
            return "0x" + unchecked((uint)exitCode).ToString("X8");
        }

        private static void ShowError(string message)
        {
#if ASSIFT_LAUNCHER_TESTING
            Console.Error.WriteLine(message);
#else
            MessageBox.Show(
                message,
                "ASSIFT",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
#endif
        }
    }
}
