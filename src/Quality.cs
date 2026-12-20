using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

sealed partial class Benshi {
    // Only the dedicated worker and its descendants belong to this job.
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, ref Limits data, int size);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [StructLayout(LayoutKind.Sequential, Size=144)]
    struct Limits {
        public long processTime, jobTime;
        public uint flags;
        public IntPtr min, max;
        public uint processes;
        public IntPtr affinity;
        public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct CpuRate { public uint flags, rate; }
    [DllImport("kernel32.dll",EntryPoint="SetInformationJobObject",SetLastError=true)]
    static extern bool SetCpuRate(IntPtr job,int type,ref CpuRate data,int size);
    static void Quality(string[] args) {
        using(var f = new Benshi()) {
            f.ReadCores();
            var root = AppDomain.CurrentDomain.BaseDirectory;
            string film, models, quant;
            bool fp16=args.Contains("--fp16");
            bool cli = args.Length >= 4;
            if(cli) {
                film = Path.GetFullPath(args[1]);
                models = Path.GetFullPath(args[2]);
                quant = args[3];
            } else {
                using(var open = new OpenFileDialog { Title="Choose a film for local translation" }) {
                    if(open.ShowDialog()!=DialogResult.OK) return;
                    film=open.FileName;
                    if(f.SpacePreview(root,film,null)!=DialogResult.OK) return;
                }
                models=ModelStore.Active();
                quant="RESTORE";
            }
            ModelStore.ValidateFolder(models);
            if(quant!="RESTORE" && quant!="HY30" && quant!="CAT7"  && quant!="HY7" && quant!="Q6_K" && quant!="Q8_0" && quant!="Q5_K_M") throw new Exception("Choose Hy-MT2-30B-A3B-Q5_K_M.gguf, CAT-Translate-7b.Q8_0.gguf, HY-MT2-7B-Q8_0.gguf, Qwen2.5-14B-Instruct-Q5_K_M.gguf, Qwen_Qwen3-32B-Q6_K.gguf or Qwen_Qwen3-32B-Q8_0.gguf.");
            if(Path.GetPathRoot(models).Equals(@"C:\",StringComparison.OrdinalIgnoreCase)) throw new Exception("Select a model directory off C:.");
            if(!cli && !File.Exists(Path.Combine(models,fp16?"ggml-large-v3.bin":"ggml-large-v3-q5_0.bin")))
                throw new Exception("The selected Whisper model is missing. Choose Set up models to repair the installation.");
            while(true) {
                string mode=cli && args.Length>4 ? args[4] : "full";
                if(!cli) {
                    var choice=f.SpacePreview(root,film,quant,fp16);
                    if(choice==DialogResult.Cancel) return;
                    mode=choice==DialogResult.Retry ? "calibrate" : "full";
                }
                if(!RunWorker(f,root,film,models,quant,mode,cli,fp16,args.Contains("--resume"))) return;
            }
        }
    }
    static bool RunWorker(Benshi f,string root,string film,string models,string quant,string mode,bool cli,bool fp16,bool resume) {
        if(!new[]{"listen","benchmark","full","transcribe","affinity-test","calibrate"}.Contains(mode)) throw new Exception("Invalid mode");
        var parent=Path.GetDirectoryName(film);
        var prefix=Path.GetFileName(film)+"-"+quant+"-"+(fp16?"fp16":"q5")+"-"+mode+"-";
        var output=Path.Combine(parent,prefix+DateTime.Now.ToString("yyyyMMdd-HHmmss-fff"));
        if(resume || !cli) {
            var prior=Directory.EnumerateDirectories(parent).Where(d=>Path.GetFileName(d).StartsWith(prefix,StringComparison.OrdinalIgnoreCase)
                && (File.GetAttributes(d)&FileAttributes.ReparsePoint)==0 && File.Exists(Path.Combine(d,"benshi-session.json"))
                && !File.Exists(Path.Combine(d,"benshi-finished.json"))).OrderByDescending(d=>d).FirstOrDefault();
            if(prior!=null){
                var answer=cli?DialogResult.Yes:MessageBox.Show("Resume saved work in "+prior+"? Choose No for a new run.","Unfinished subtitles",MessageBoxButtons.YesNoCancel);
                if(answer==DialogResult.Cancel)return false;
                if(answer==DialogResult.Yes)output=prior;
            } else if(resume)throw new Exception("No matching unfinished job.");
        }
        Directory.CreateDirectory(output);
        var info = new ProcessStartInfo(Path.Combine(root,@"node\node.exe"),"quality.mjs") {
            WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true,
            RedirectStandardOutput=true, RedirectStandardError=true, StandardOutputEncoding=System.Text.Encoding.UTF8,
            StandardErrorEncoding=System.Text.Encoding.UTF8
        };
        var vars=info.EnvironmentVariables;
        vars["FILM"]=film; vars["MODEL_HOME"]=models; vars["QUANT"]=quant; vars["OUTPUT"]=output;
        vars["TEMP"]=vars["TMP"]=output;
        vars["MODE"]=mode; vars["ASR"]=fp16?"fp16":"q5";
        var label=new Label {Dock=DockStyle.Fill,Padding=new Padding(16),Text="Starting local translation..."};
        var bar=new ProgressBar {Dock=DockStyle.Bottom};
        var shared=new CheckBox {Dock=DockStyle.Bottom,Checked=true,Text="Shared mode"};
        var picker=f.CorePicker();
        shared.CheckedChanged+=(s,e)=>picker.Enabled=shared.Checked;
        f.Controls.Add(label);
        f.Controls.Add(picker);
        f.Controls.Add(bar);f.Controls.Add(shared);
        f.Width=730;f.Height=310;f.Text=mode=="calibrate"?"Benshi | Two-minute sample (processing can take longer)":"Benshi | Maximum accuracy";

        using(var p=new Process{StartInfo=info})
        using(var log=new StreamWriter(Path.Combine(output,"run.log"),true){AutoFlush=true}) {
            var job=CreateJobObject(IntPtr.Zero,null);
            if(job==IntPtr.Zero) throw new Exception("Cannot create CPU job");
            string last="",failure="";
            Action<string> report = line => {
                if(line==null) return;
                lock(log) {log.WriteLine(DateTime.Now.ToString("HH:mm:ss")+" "+line);last=line;if(line.Contains("needs ") && line.Contains("free")) failure=line;}
            };
            p.OutputDataReceived+=(s,e)=>report(e.Data);
            p.ErrorDataReceived+=(s,e)=>report(e.Data);
            long previous=0;
            int previousRate=-1;
            bool previousShared=false,previousBoost=false;
            int previousActive=0;
            bool rateSupported=true;
            bool steady=cli && Environment.GetCommandLineArgs().Contains("--no-idle-boost");
            var clock=Stopwatch.StartNew();
            Action update=()=>{
                bool boost=!steady && Away();
                if(!steady && mode=="affinity-test") boost = clock.Elapsed.TotalSeconds >= 3 && clock.Elapsed.TotalSeconds < 6;
                long mask=shared.Checked && !boost ? f.SharedMask(false) : f.full;
                int budgetCores=shared.Checked?(boost?f.IdleCores:f.activeCores):f.masks.Count;
                int percent=(int)Math.Ceiling(100.0*budgetCores/f.masks.Count);
                if(mask==previous && percent==previousRate && previousShared==shared.Checked &&
                    previousBoost==boost && previousActive==f.activeCores)return;
                previousShared=shared.Checked;
                previousBoost=boost;
                previousActive=f.activeCores;
                // JobObjectCpuRateControlInformation, ENABLE | HARD_CAP.
                // Some Windows remote sessions allow affinity only.
                if(rateSupported){
                    var rate=new CpuRate{flags=5,rate=(uint)(percent*100)};
                    if(!SetCpuRate(job,15,ref rate,Marshal.SizeOf(typeof(CpuRate)))){
                        if(previousRate!=-1)throw new Exception("Failed to update the Windows CPU budget");
                        rateSupported=false;
                        report("Using physical core limits only. Windows error "+Marshal.GetLastWin32Error());
                    }
                }
                if(!rateSupported && shared.Checked)mask=f.SharedMask(boost);
                var limits=new Limits{flags=0x2000|0x10|0x20,priority=shared.Checked?0x4000u:0x20u,affinity=new IntPtr(mask)};
                if(!SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(typeof(Limits)))) throw new Exception("CPU limit failed");
                int cores=f.masks.Count(x=>(x&mask)!=0);
                int threads=Math.Min(16,Math.Min(cores,budgetCores));
                string budget=Path.Combine(output,"cores");
                File.WriteAllText(budget+".tmp",threads.ToString());
                if(File.Exists(budget))File.Replace(budget+".tmp",budget,null);
                else File.Move(budget+".tmp",budget);
                shared.Text="Shared mode | "+(!shared.Checked?"Off":boost?"Idle boost":"Active")+" | "+
                    (rateSupported?percent+"% CPU limit":cores+" physical cores")+" | "+threads+
                    " worker threads"+(steady?" | Idle boost disabled":" | After 5 min idle: "+f.IdleCores+" core budget");
                report("Physical cores "+cores+" | mask "+mask.ToString("X")+" | "+shared.Text);
                previous=mask;previousRate=percent;
            };
            try {
                update();
                p.Start();
                if(!AssignProcessToJobObject(job,p.Handle)) {p.Kill();throw new Exception("Cannot enforce shared CPU mode");}
                p.BeginOutputReadLine();p.BeginErrorReadLine();
                p.StandardInput.WriteLine("start");p.StandardInput.Close();
                if(!cli) f.Show();
                while(!p.WaitForExit(500)) {
                    if(f.IsDisposed) break;
                    update();
                    string msg;
                    lock(log) msg=last;
                    int percent;
                    if(int.TryParse(msg.Split('%')[0],out percent)) bar.Value=Math.Max(0,Math.Min(99,percent));
                    label.Text=msg+Environment.NewLine+output;
                    Application.DoEvents();
                }
                CloseHandle(job);job=IntPtr.Zero;
                p.WaitForExit();
                Environment.ExitCode=p.ExitCode;
                if(!cli && !f.IsDisposed) {
                    f.Hide();
                    if(p.ExitCode!=0) MessageBox.Show((failure==""?last:failure)+Environment.NewLine+"Check "+output+@"\run.log");
                    else if(mode=="calibrate") {
                        MessageBox.Show("Benchmark saved for this PC. Sample files are in "+output+Environment.NewLine+
                            "Review the updated estimate before starting the full run. You can cancel to keep just the sample.");
                        f.Controls.Clear();
                        label.Dispose(); bar.Dispose(); shared.Dispose(); picker.Dispose();
                        return true;
                    } else MessageBox.Show("Saved in "+output+Environment.NewLine+"Check voices.en.srt and voices.ja.srt if present for possible overlapping dialogue. Review timing in a subtitle editor.");
                }
                return false;
            } finally {if(job!=IntPtr.Zero) CloseHandle(job);}
        }
    }
}
