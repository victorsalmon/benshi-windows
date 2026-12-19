using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

sealed partial class Benshi {
    DialogResult SpacePreview(string root,string film,string quant,bool fp16=false) {
        var info=new ProcessStartInfo(Path.Combine(root,@"node\node.exe"),"storage.mjs") {
            WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true,
            RedirectStandardOutput=true, RedirectStandardError=true,
            StandardOutputEncoding=Encoding.UTF8, StandardErrorEncoding=Encoding.UTF8
        };
        info.EnvironmentVariables["FILM"]=film;
        info.EnvironmentVariables["ASR"]=fp16?"fp16":"q5";
        info.EnvironmentVariables["QUANT"]=quant??"";
        string[] lines;
        using(var probe=Process.Start(info)) {
            var errors=probe.StandardError.ReadToEndAsync();
            lines=probe.StandardOutput.ReadToEnd().Replace("\r","").Split('\n');
            probe.WaitForExit();
            if(probe.ExitCode!=0 || lines.Length<4)
                throw new Exception("Could not estimate disk space. "+errors.Result);
        }
        bool ready=lines[0]=="1", cached=lines[1]=="1", enoughSample=lines[2]=="1";
        bool picked=quant!=null;
        using(var dialog=new Form {
            Text=picked?"Benshi | Before processing":"Benshi | Space for this film",
            Width=780,Height=Math.Min(730,Screen.PrimaryScreen.WorkingArea.Height),Padding=new Padding(14),
            StartPosition=FormStartPosition.CenterScreen,MinimizeBox=false
        }) {
            var title=new Label { Dock=DockStyle.Top, Height=46,
                Text=ready ? (cached?"Disk space   /   Saved benchmark":"Disk space   /   First estimate") : "More disk space needed",
                ForeColor=ready?System.Drawing.Color.DarkSlateGray:System.Drawing.Color.Firebrick,
                Font=new System.Drawing.Font("Segoe UI",15,System.Drawing.FontStyle.Bold)};
            var text=new TextBox {Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,
                Dock=DockStyle.Fill,Text=String.Join(Environment.NewLine,lines,3,lines.Length-3),
                Font=new System.Drawing.Font("Segoe UI",10),BackColor=System.Drawing.Color.White};
            var actions=new FlowLayoutPanel {Dock=DockStyle.Bottom,Height=54,Padding=new Padding(6)};
            var proceed=new Button {AutoSize=true,Height=32,Text=picked?"Start full run":"Choose local model...",
                Enabled=picked?ready:ready||enoughSample,DialogResult=DialogResult.OK};
            var sample=new Button {AutoSize=true,Height=32,Text=cached?"Redo two-minute benchmark":"Run two-minute benchmark",
                Enabled=enoughSample,DialogResult=DialogResult.Retry};
            var cancel=new Button {AutoSize=true,Height=32,Text="Cancel",DialogResult=DialogResult.Cancel};
            if(picked && !cached) actions.Controls.Add(sample);
            actions.Controls.Add(proceed);
            if(picked && cached) actions.Controls.Add(sample);
            actions.Controls.Add(cancel);
            dialog.Controls.Add(text);
            if(picked)dialog.Controls.Add(CorePicker());
            dialog.Controls.Add(actions);
            dialog.Controls.Add(title);
            dialog.CancelButton=cancel;
            dialog.Shown+=(sender,e)=>{text.Select(0,0);text.ScrollToCaret();};
            return dialog.ShowDialog();
        }
    }
}
