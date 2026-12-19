using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed partial class Benshi : Form {
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint size, time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Input value);
    [DllImport("kernel32.dll")] static extern bool GetLogicalProcessorInformation(IntPtr data, ref uint length);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    readonly List<long> masks = new List<long>();
    readonly long full = Process.GetCurrentProcess().ProcessorAffinity.ToInt64();
    int activeCores;
    int Suggested { get { return Math.Max(1,masks.Count-4); } }
    int IdleCores { get { return Math.Max(activeCores,masks.Count*3/4); } }
    readonly string preference = Path.Combine(Settings,"active-cores.txt");
    DateTime savedAt;
    void ReadPreference() {
        try {
            var stamp=File.GetLastWriteTimeUtc(preference);
            if(activeCores!=0 && stamp==savedAt)return;
            int n;
            activeCores=File.Exists(preference) && int.TryParse(File.ReadAllText(preference),out n) && n>0
                ? Math.Min(n,masks.Count) : Suggested;
            savedAt=stamp;
        } catch(IOException) { if(activeCores==0)activeCores=Suggested; }
          catch(UnauthorizedAccessException) { if(activeCores==0)activeCores=Suggested; }
    }
    FlowLayoutPanel CorePicker() {
        ReadPreference();
        var panel=new FlowLayoutPanel { Dock=DockStyle.Bottom, Height=44, Padding=new Padding(4), WrapContents=false, AutoScroll=true };
        var number=new NumericUpDown { Minimum=1,Maximum=masks.Count,Value=activeCores,Width=56,
            AccessibleName="Physical cores while I work" };
        var suggested=new Button { AutoSize=true,Text="Use suggested ("+Suggested+")" };
        var free=new Label {AutoSize=true, Margin=new Padding(6,7,0,0)};
        Action describe=()=>free.Text=(masks.Count-activeCores)+" left free";
        describe();
        panel.Controls.Add(new Label {AutoSize=true,Margin=new Padding(3,7,4,0),Text="While I work, use"});
        panel.Controls.Add(number);
        panel.Controls.Add(new Label {AutoSize=true,Margin=new Padding(3,7,6,0),Text="of "+masks.Count+" physical cores"});
        panel.Controls.Add(suggested);
        panel.Controls.Add(free);
        suggested.Click+=(s,e)=>number.Value=Suggested;
        number.ValueChanged+=(s,e)=>{
            if(activeCores==(int)number.Value)return;
            activeCores=(int)number.Value;
            describe();
            string temp=preference+"."+Guid.NewGuid()+".tmp";
            try {
                File.WriteAllText(temp,activeCores.ToString());
                if(File.Exists(preference)) File.Replace(temp,preference,null);
                else File.Move(temp,preference);
                savedAt=File.GetLastWriteTimeUtc(preference);
            } catch(Exception ex) {
                free.Text="Session only";
                MessageBox.Show("Cannot save the core limit. "+ex.Message);
            }
        };
        var sync=new Timer {Interval=1000};
        sync.Tick+=(s,e)=>{
            if(number.Focused)return;
            ReadPreference();
            if(number.Value!=activeCores){number.Value=activeCores;describe();}
        };
        panel.Disposed+=(s,e)=>sync.Dispose();
        sync.Start();
        return panel;
    }
    static bool Away() {
        var value = new Input { size = 8 };
        return GetLastInputInfo(ref value) && unchecked((uint)Environment.TickCount - value.time) >= 300000;
    }
    void ReadCores() {
        uint size = 0;
        GetLogicalProcessorInformation(IntPtr.Zero, ref size);
        IntPtr data = Marshal.AllocHGlobal((int)size);
        try {
            if (!GetLogicalProcessorInformation(data, ref size)) throw new Exception("Cannot read CPU topology.");
            // x64 SYSTEM_LOGICAL_PROCESSOR_INFORMATION: mask, relationship, union.
            for (int offset = 0; offset + 32 <= size; offset += 32) {
                long mask = Marshal.ReadInt64(data, offset) & full;
                if (Marshal.ReadInt32(data, offset + 8) == 0 && mask != 0) masks.Add(mask);
            }
        } finally { Marshal.FreeHGlobal(data); }
        if (masks.Count == 0) throw new Exception("No available cores.");
        ReadPreference();
    }
    long SharedMask(bool away) {
        int budget=away?IdleCores:activeCores;
        return masks.Skip(masks.Count-budget).Aggregate(0L,(a,b)=>a|b);
    }

    static readonly string Settings=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Benshi");
    [STAThread] static void Main(string[] args) {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        try {
            Directory.CreateDirectory(Settings);
            if(args.Length>0 && args[0]=="--quality"){Quality(args);return;}
            using(var window=new Benshi{Text="Benshi   /   Windows beta",Width=760,Height=425,MinimumSize=new System.Drawing.Size(720,420),StartPosition=FormStartPosition.CenterScreen}){
                window.ReadCores();
                window.BuildHome();
                Application.Run(window);
            }
        } catch(Exception ex){
            Environment.ExitCode=1;
            if(args.Length<4)MessageBox.Show(ex.Message,"Benshi");else Console.Error.WriteLine(ex.Message);
        }
    }
}
