using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;

internal static class ModelStore {
    static readonly string settings=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Benshi","models.txt");
    static string[][] Files(){
        using(var input=new StreamReader(typeof(ModelStore).Assembly.GetManifestResourceStream("weights")))
            return input.ReadToEnd().Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries).Select(x=>x.Split('|')).ToArray();
    }
    internal static void ValidateFolder(string folder){
        if(!System.Text.RegularExpressions.Regex.IsMatch(folder,@"^[A-Za-z]:[\\/]"))
            throw new IOException("Choose a local drive other than C:.");
        string full=Path.GetFullPath(folder);
        string root=Path.GetPathRoot(full);
        if(root.Equals(@"C:\",StringComparison.OrdinalIgnoreCase)||new DriveInfo(root).DriveType!=DriveType.Fixed)
            throw new IOException("Choose a fixed drive other than C:.");
        for(var d=new DirectoryInfo(full);d!=null;d=d.Parent)
            if(d.Exists && (d.Attributes & FileAttributes.ReparsePoint)!=0)
                throw new IOException("Choose a folder without links or mount points.");
        var device=new System.Text.StringBuilder(1024);
        if(QueryDosDevice(root.Substring(0,2),device,device.Capacity)==0 || !device.ToString().StartsWith(@"\Device\HarddiskVolume",StringComparison.OrdinalIgnoreCase))
            throw new IOException("Choose a local volume, not a mapped drive.");
    }
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int QueryDosDevice(string name,System.Text.StringBuilder target,int capacity);
    static string Target(string folder,string name){
        string file=Path.GetFullPath(Path.Combine(folder,name));
        ValidateFolder(Path.GetDirectoryName(file));
        if(File.Exists(file)&&(File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)
            throw new IOException("Linked model files are not supported.");
        return file;
    }
    internal static string Active(){
        if(!File.Exists(settings))throw new IOException("Select Set up models before choosing a film.");
        string folder=File.ReadAllText(settings);
        ValidateFolder(folder);
        foreach(var f in Files()){
            string path=Target(folder,f[2]);
            if(!File.Exists(path)||new FileInfo(path).Length!=long.Parse(f[3]))
                throw new IOException("Select Set up models to repair missing files.");
        }
        return folder;
    }
    internal static void Verify(string path,long bytes,string hash){
        if(new FileInfo(path).Length!=bytes)throw new IOException("Incomplete file: "+Path.GetFileName(path));
        using(var stream=File.OpenRead(path))
        using(var sha=SHA256.Create()){
            if(!BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").Equals(hash,StringComparison.OrdinalIgnoreCase))
                throw new IOException("Checksum failed. Move this file aside and retry: "+path);
        }
    }
    internal static async Task Download(HttpClient client,string url,string part,long size,Action<long> progress,CancellationToken cancel){
        long offset=File.Exists(part)?new FileInfo(part).Length:0;
        using(var request=new HttpRequestMessage(HttpMethod.Get,url)){
            if(offset>0)request.Headers.Range=new RangeHeaderValue(offset,null);
            using(var response=await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,cancel)){
                response.EnsureSuccessStatusCode();
                if(response.RequestMessage.RequestUri.Scheme!="https")throw new IOException("Expected HTTPS");
                if(response.StatusCode==HttpStatusCode.OK)offset=0;
                else if(response.StatusCode!=HttpStatusCode.PartialContent||response.Content.Headers.ContentRange==null||
                    response.Content.Headers.ContentRange.From!=offset)throw new IOException("Invalid download range");
                using(var input=await response.Content.ReadAsStreamAsync())
                using(var reg=cancel.Register(input.Dispose))
                using(var output=new FileStream(part,offset==0?FileMode.Create:FileMode.Append,FileAccess.Write,FileShare.None)){
                    byte[] buffer=new byte[262144];
                    long next=offset;
                    int n;
                    while((n=await input.ReadAsync(buffer,0,buffer.Length,cancel))>0){
                        offset+=n;
                        if(offset>size)throw new IOException("Oversized model response");
                        output.Write(buffer,0,n);
                        if(offset>=next){progress(offset);next=offset+4000000;}
                    }
                }
            }
        }
    }
    internal static async Task Install(string folder,Action<string> report,CancellationToken cancel,bool remember){
        ValidateFolder(folder);
        var files=Files();
        long total=files.Sum(f=>long.Parse(f[3])),done=0,needed=0;
        foreach(var f in files){
            string dest=Target(folder,f[2]);
            long size=long.Parse(f[3]);
            string temp=Target(folder,f[2]+".partial");
            if(!File.Exists(dest))needed+=size-(File.Exists(temp)?Math.Min(size,new FileInfo(temp).Length):0);
        }
        if(new DriveInfo(Path.GetPathRoot(folder)).AvailableFreeSpace<needed)
            throw new IOException("Free at least "+Math.Ceiling(needed/1e9)+" GB on the selected drive for remaining downloads.");
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        using(var client=new HttpClient())
        foreach(var f in files){
            cancel.ThrowIfCancellationRequested();
            string dest=Target(folder,f[2]),part=Target(folder,f[2]+".partial");
            long size=long.Parse(f[3]);
            Directory.CreateDirectory(Path.GetDirectoryName(dest));
            bool existing=File.Exists(dest);
            if(!existing&&(!File.Exists(part)||new FileInfo(part).Length<size)){
                string url="https://huggingface.co/"+f[0]+"/resolve/main/"+f[1];
                await Download(client,url,part,size,n=>report(Math.Min(99,100*(done+n)/total)+"%   Downloading "+f[2]),cancel);
            }
            report("Verifying "+f[2]);
            Verify(existing?dest:part,size,f[4]);
            if(!existing)File.Move(part,dest);
            done+=size;
        }
        cancel.ThrowIfCancellationRequested();
        if(remember)File.WriteAllText(settings,folder);
        report("100%   Models verified. Choose a film.");
    }
}
