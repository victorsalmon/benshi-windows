using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using System.Reflection;
using System.Text;

class Checks {
    class Mock:HttpMessageHandler {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r,CancellationToken token){
            if(r.Headers.Range.ToString()!="bytes=3-")throw new Exception("Expected range");
            var res=new HttpResponseMessage(HttpStatusCode.PartialContent){RequestMessage=r,Content=new ByteArrayContent(Encoding.ASCII.GetBytes("def"))};
            res.Content.Headers.ContentRange=new System.Net.Http.Headers.ContentRangeHeaderValue(3,5,6);
            return Task.FromResult(res);
        }
    }
    static void Reject(Action check){
        try{check();}catch(IOException){return;}
        throw new Exception("Expected refusal");
    }
    static void Main(string[] args){
        Reject(()=>ModelStore.ValidateFolder(@"C:\models"));
        Reject(()=>ModelStore.ValidateFolder(@"c:/other"));
        Reject(()=>ModelStore.ValidateFolder(@"\\server\share"));
        Reject(()=>ModelStore.ValidateFolder("relative"));
        var file=Path.GetTempFileName();
        File.WriteAllText(file,"abc",Encoding.ASCII);
        using(var client=new HttpClient(new Mock()))
            ModelStore.Download(client,"https://example.org/test",file,6,x=>{},CancellationToken.None).GetAwaiter().GetResult();
        ModelStore.Verify(file,6,"bef57ec7f53a6d40beb640a780a639c83bc29ac8a9816f1fc6c5c6dcd93c4721");
        Reject(()=>ModelStore.Verify(file,6,"0"));
        File.Delete(file);
        Console.WriteLine("Drive policy, HTTP resume and SHA-256 tests passed");
        if(args.Length>0){
            var assembly=Assembly.LoadFile(Path.GetFullPath(args[0]));
            using(var raw=assembly.GetManifestResourceStream("payload"))
            using(var digest=new StreamReader(assembly.GetManifestResourceStream("digest")))
                Payload.Install(raw,args[1],digest.ReadToEnd().Trim());
            Reject(()=>Payload.Install(null,args[1],""));
            Console.WriteLine("Fresh extraction and existing-install protection passed");
        }
    }
}
