using System;
using System.IO;
using System.IO.Compression;
using System.Windows.Forms;
using System.Reflection;
using System.Threading.Tasks;
using System.Security.Cryptography;

internal static class Payload {
    internal static void Install(Stream data,string folder,string sha){
        if(Directory.Exists(folder)||File.Exists(folder))throw new IOException("Choose a new destination. Existing installations are left intact.");
        using(var alg=SHA256.Create()){
            var digest=BitConverter.ToString(alg.ComputeHash(data)).Replace("-","");
            if(!digest.Equals(sha,StringComparison.OrdinalIgnoreCase))throw new IOException("Damaged installation package.");
        }
        data.Position=0;
        if(folder.Length>96)throw new IOException("Choose a shorter installation path (under 96 characters).");
        var staging=Path.Combine(Path.GetDirectoryName(folder),"Benshi-"+Guid.NewGuid().ToString("N").Substring(0,12));
        Directory.CreateDirectory(staging);
        using(var zip=new ZipArchive(data,ZipArchiveMode.Read)){
            zip.ExtractToDirectory(staging);
        }
        if(!File.Exists(Path.Combine(staging,"Benshi.exe")))throw new IOException("Missing Benshi executable.");
        Directory.Move(staging,folder);
    }
}

internal static class Setup {
    [STAThread] static void Main(){
        Application.EnableVisualStyles();
        var form=new Form{Text="Install Benshi for Windows",Width=610,Height=265,StartPosition=FormStartPosition.CenterScreen};
        var body=new FlowLayoutPanel{Dock=DockStyle.Fill,Padding=new Padding(18),FlowDirection=FlowDirection.TopDown,AutoScroll=true,WrapContents=false};
        var text=new Label{Width=530,Height=65,Text="Choose a parent folder. A new Benshi folder will hold the app and its dependencies (about 700 MB). Models are selected in the app and require another 35.7 GB off C:."};
        var install=new Button{Text="Choose folder and install…",AutoSize=true};
        var status=new Label{Width=530,Height=75};
        bool busy=false;
        form.FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
        install.Click+=async(s,e)=>{
            using(var dialog=new FolderBrowserDialog{Description="Choose a folder for the Benshi application"}){
                if(dialog.ShowDialog(form)!=DialogResult.OK)return;
                string dest=Path.Combine(dialog.SelectedPath,"Benshi");
                busy=true;install.Enabled=false;status.Text="Checking and unpacking dependencies…";
                try{
                    await Task.Run(()=>{
                        var app=Assembly.GetExecutingAssembly();
                        using(var data=app.GetManifestResourceStream("payload"))
                        using(var reader=new StreamReader(app.GetManifestResourceStream("digest")))
                            Payload.Install(data,dest,reader.ReadToEnd().Trim());
                    });
                    status.Text="Installed. Open Benshi.exe in "+dest+". To uninstall, delete that folder. Your models remain separate.";
                    install.Text="Done";install.Visible=false;
                    System.Diagnostics.Process.Start("explorer.exe","\""+dest+"\"");
                }catch(Exception ex){status.Text=ex.Message;install.Enabled=true;}
                finally{busy=false;}
            }
        };
        body.Controls.AddRange(new Control[]{text,install,status});form.Controls.Add(body);Application.Run(form);
    }
}

