<p align="center"><img src="resources/branding/ais-ide-logo.svg" alt="AIS IDE logo" width="128"></p>

# AIS IDE

AIS IDE is a code editor for Windows with **AIS Agent**, an AI coding agent, built in. Use it with the model provider you choose.

## Download

Get the Windows 64-bit installer from the [Releases page](https://github.com/jaiganesh12101994/ais-ide/releases). It is not code-signed yet, so Windows may show an "Unknown publisher" warning. There are no automatic updates.

## AIS Agent

- **Chat mode** answers questions about your project. **Agent mode** edits files and runs commands.
- **You choose what needs your approval:** Manual Approval, Auto Approval, Full Access or Custom rules.
- Changes can be reviewed and undone, and conversations are kept.

With Full Access, the agent can change or delete files anywhere on your computer without asking.

The [user manual](src/vs/workbench/browser/actions/media/AIS-IDE-User-Manual.md) explains everything. Extensions come from [Open VSX](https://open-vsx.org).

## Build from source

You need Node.js (the version in `.nvmrc`), pnpm, Python and the Visual Studio C++ build tools.

```
pnpm install
pnpm run compile
node extensions/ais-agent/scripts/downloadEngine.mts
scripts\code.bat
```

## License and credits

AIS IDE is built on [Code - OSS](https://github.com/microsoft/vscode) by Microsoft, and AIS Agent uses the [OpenCode](https://github.com/anomalyco/opencode) engine. Both are under the MIT license. See [LICENSE.txt](LICENSE.txt), [ThirdPartyNotices.txt](ThirdPartyNotices.txt) and the [AIS Agent notices](extensions/ais-agent/ThirdPartyNotices.txt).

AIS IDE is an independent project. It is not affiliated with or endorsed by Microsoft or OpenCode.
