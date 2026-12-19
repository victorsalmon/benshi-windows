# Signing and release status

This is a source beta maintained by Victor Salmon. No signing certificate has been issued for this project. A passing CI build is not a signed release.

## Direct download

We are pursuing the [SignPath Foundation](https://signpath.org/apply) open-source program. Review the [terms](https://signpath.org/terms) before applying. Keep MFA on for all accounts. All outside contributions require maintainer review. Confirm release approvers and backup reviewers before enabling signing.

Use a reviewed GitHub Actions build. Request signing only for Benshi-owned executables. Sign Benshi.exe before assembling the payload, recompute the archive digest and sign BenshiSetup.exe last. Do not sign third-party components as Benshi. Require independent release approval and verify both signatures and timestamps with SignTool. Publish the required attribution only after acceptance.

## Microsoft Store

Register as an individual and verify identity at [Microsoft Store developer registration](https://storedeveloper.microsoft.com/). Reserve the product and copy the exact Identity Name, Publisher and PublisherDisplayName from Product identity into the Identity, Publisher and DisplayName parameters of packaging/store.ps1. The development MSIX is not the submission identity.

The runFullTrust capability is needed to run local FFmpeg, transcription and translation workers, assign CPU budgets and create subtitles beside the film. The app only downloads model data after consent. It does not install new runtime code on first launch. Check Store policies and run the Windows App Certification Kit on a clean test system. Submit the MSIX for Microsoft certification and Store signing. Store signing does not sign the independent EXE.

## Release checklist

- Verify upstream licences and include all required notices and corresponding source for the exact redistributed binaries, including the LGPL FFmpeg build.
- Check dependency vulnerability reports, binary provenance and the model manifest. Confirm the published archive hashes are still reachable.
- On a fresh Windows x64 user profile test the installer interface, path refusal, cancellation, download resume, reboot and model verification. Test the native film picker, sample, pause and resume, SRTs, shared CPU settings and uninstall.
- Publish no binaries until the above checks and the applicable signing review pass.
