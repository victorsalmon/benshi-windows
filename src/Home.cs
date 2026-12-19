using System;
using System.IO;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

sealed partial class Benshi {
    void BuildHome(){
        Font=new Font("Segoe UI",10);
        Padding=new Padding(18);
        var body=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true};
        var setup=new Button{Text="1   Set up models",AutoSize=true,Padding=new Padding(8)};
        var film=new Button{Text="2   Choose a film",AutoSize=true,Padding=new Padding(8)};
        var cancel=new Button{Text="Pause",Enabled=false,AutoSize=true};
        var buttons=new FlowLayoutPanel{Width=625,Height=54};
        buttons.Controls.AddRange(new Control[]{setup,film,cancel});
        var status=new Label{Width=620,Height=68,AutoEllipsis=true};
        try{status.Text="Ready   •   "+ModelStore.Active();}catch(IOException e){status.Text=e.Message;}
        body.Controls.Add(new Label{Text="Benshi   /   Restoration",AutoSize=true,Font=new Font("Georgia",20)});
        body.Controls.Add(new Label{Text="Japanese audio to Japanese and English draft subtitles. Check every line.\nModels need 35.4 GB on a drive other than C:. Film processing stays on your PC.",Width=620,Height=60});
        body.Controls.Add(buttons);
        body.Controls.Add(status);
        var links=new LinkLabel{Text="Setup help and volunteer feedback",AutoSize=true};
        links.LinkClicked+=(s,e)=>System.Diagnostics.Process.Start("https://www.clocklobster.com/benshi/");
        body.Controls.Add(links);
        Controls.Add(body);
        Controls.Add(CorePicker());
        System.Threading.CancellationTokenSource pending=null;
        cancel.Click+=(s,e)=>{if(pending!=null)pending.Cancel();};
        FormClosing+=(s,e)=>{if(pending!=null){pending.Cancel();e.Cancel=true;status.Text="Finishing the current file check. Close again when paused."; }};
        setup.Click+=async(s,e)=>{
            using(var dialog=new FolderBrowserDialog{Description="Choose a dedicated model folder on a fixed drive other than C:. Select the same folder to resume."}){
                if(dialog.ShowDialog(this)!=DialogResult.OK)return;
                string folder=dialog.SelectedPath;
                if(MessageBox.Show(this,"Download and verify up to 35.4 GB of model files from Hugging Face in "+folder+"? Existing matching files will be reused. See MODEL-LICENSES.md for separate model terms.","Benshi",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
                setup.Enabled=film.Enabled=false;cancel.Enabled=true;
                pending=new System.Threading.CancellationTokenSource();
                status.Text="Checking free space…";
                try{
                    await Task.Run(()=>ModelStore.Install(folder,msg=>BeginInvoke(new Action(()=>status.Text=msg)),pending.Token,true));
                }catch(Exception ex){status.Text=pending.IsCancellationRequested?"Paused. Choose the same folder to resume.":ex.Message;}
                finally{pending.Dispose();pending=null;cancel.Enabled=false;setup.Enabled=film.Enabled=true;}
            }
        };
        film.Click+=(s,e)=>{
            try{ModelStore.Active();Hide();Quality(new string[0]);}
            catch(Exception ex){MessageBox.Show(ex.Message,"Benshi");}
            finally{Show();}
        };
    }
}
