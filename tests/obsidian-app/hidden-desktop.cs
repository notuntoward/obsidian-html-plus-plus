// Starts a process on a private, never-shown Windows desktop, so the test Obsidian
// window cannot appear on the user's screen or take focus. Usage:
//   hidden-desktop.exe <desktop-name> <command line>
// Prints the child PID, then waits for the child to exit.
using System;
using System.Runtime.InteropServices;
using System.Text;

static class HiddenDesktop
{
	[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
	static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr devMode, uint flags, uint access, IntPtr attributes);

	[DllImport("user32.dll")]
	static extern bool CloseDesktop(IntPtr desktop);

	[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
	struct StartupInfo
	{
		public int cb;
		public string reserved;
		public string desktop;
		public string title;
		public int x, y, xSize, ySize, xCountChars, yCountChars, fillAttribute, flags;
		public short showWindow, reserved2;
		public IntPtr reserved3, stdInput, stdOutput, stdError;
	}

	[StructLayout(LayoutKind.Sequential)]
	struct ProcessInfo
	{
		public IntPtr process, thread;
		public int processId, threadId;
	}

	[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
	static extern bool CreateProcessW(string application, StringBuilder commandLine, IntPtr processAttributes, IntPtr threadAttributes,
		bool inheritHandles, uint creationFlags, IntPtr environment, string currentDirectory, ref StartupInfo startupInfo, out ProcessInfo processInfo);

	[DllImport("kernel32.dll")]
	static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

	const uint GenericAll = 0x10000000;

	static int Main(string[] args)
	{
		if (args.Length != 2) { Console.Error.WriteLine("usage: hidden-desktop <desktop-name> <command line>"); return 1; }
		IntPtr desktop = CreateDesktopW(args[0], IntPtr.Zero, IntPtr.Zero, 0, GenericAll, IntPtr.Zero);
		if (desktop == IntPtr.Zero) { Console.Error.WriteLine("CreateDesktop failed: " + Marshal.GetLastWin32Error()); return 2; }
		StartupInfo startup = new StartupInfo();
		startup.cb = Marshal.SizeOf(typeof(StartupInfo));
		startup.desktop = args[0];
		ProcessInfo child;
		if (!CreateProcessW(null, new StringBuilder(args[1]), IntPtr.Zero, IntPtr.Zero, false, 0, IntPtr.Zero, null, ref startup, out child))
		{
			Console.Error.WriteLine("CreateProcess failed: " + Marshal.GetLastWin32Error());
			CloseDesktop(desktop);
			return 3;
		}
		Console.WriteLine(child.processId);
		Console.Out.Flush();
		WaitForSingleObject(child.process, 0xFFFFFFFF);
		CloseDesktop(desktop);
		return 0;
	}
}
