# AIS IDE User Manual

AIS IDE is a code editor with a built-in AI coding assistant, **AIS Agent**. This manual explains the main parts of the window, how to work with the agent, and where to find help.

Open this manual at any time from **Help > User Manual**.

## Contents

- [The window](#the-window)
- [Working with AIS Agent](#working-with-ais-agent)
- [Model providers](#model-providers)
- [Project rules](#project-rules)
- [Editing code](#editing-code)
- [Extensions](#extensions)
- [Settings](#settings)
- [Troubleshooting](#troubleshooting)
- [Getting help](#getting-help)

## The window

| Area | Where | What it is for |
|---|---|---|
| Activity bar | Far left | Switches the side bar between Explorer, Search, Source Control, Run and Debug, and Extensions. |
| Side bar | Left | Shows the view chosen in the activity bar, such as your project's files. |
| Editor | Centre | Where you read and edit files. Split it to see files side by side. |
| AIS Agent | Right | The AI assistant. Close it with the **X**, and bring it back with **View > Appearance > Secondary Side Bar** (`Ctrl+Alt+B`). |
| Panel | Bottom | The terminal, problems, output and debug console. Toggle it with `Ctrl+J`. |
| Status bar | Bottom edge | The branch, errors and warnings, and details about the open file. |

To start, open a project folder with **File > Open Folder**. AIS Agent works on the open folder.

## Working with AIS Agent

### Ask a question or request a change

Type in the box at the bottom of the AIS Agent panel and press `Enter`. Use `Shift+Enter` for a new line. On a new conversation you can also click one of the suggestions under **Try asking**, or continue one of your **Recent** conversations.

The buttons at the top of the panel start a **New Conversation**, open **History** and open **Settings**.

### Chat or Agent mode

Pick the mode under the prompt box:

- **Chat** answers questions and plans work. It reads your code but never changes it.
- **Agent** writes code, fixes bugs and runs commands, and asks before it changes anything.

Good requests say what you want and where, for example: *"Add input validation to the signup form in src/forms/signup.ts and add a test for it."*

While the agent works, you see its thinking, the files it reads and the commands it runs. Click **Stop** to end the task.

### Give the agent context

- Type `@` and part of a file name to mention a file.
- Click the paperclip under the prompt box and choose **Current File or Selection**, **Files and Folders**, or **Images**.
- Paste a screenshot into the prompt box with `Ctrl+V`, or drop files or images on it. To drop files from the Explorer, hold `Shift` while you drop.
- Right-click in the editor and choose **Ask AIS Agent** to ask about the selected code.
- Right-click a file in the Explorer and choose **Add to AIS Agent Prompt**.
- When the editor shows a problem, click the lightbulb and choose **Ask AIS Agent to Fix**.

Added files show as chips above the prompt box. Click a chip to open it, or its **X** to remove it. Images show a small preview.

Only some models can see images. In the model list they are marked with a picture icon. If the selected model cannot see images, a warning appears under the prompt box.

### Approve edits and commands

The shield button under the prompt box sets how much the agent may do without asking. Each project keeps its own choice.

- **Manual Approval** asks you about every edit and command. This is the default.
- **Auto Approval** lets the agent edit files in the project and run commands that only read. It asks about everything else, such as running tests, deleting files, or changing `.env` files and settings folders.
- **Full Access** never asks. The agent can change and delete files anywhere on your computer. The button turns orange while it is on.
- **Custom** follows your own rules file. Choosing it the first time opens the file, which explains the format; **Edit Approval Rules** in the menu opens it again. The rules apply to every project set to Custom.

In Chat mode the button is hidden, because the agent only reads.

When the agent asks, you can choose:

- **Allow** to let it go ahead once.
- **Allow in Conversation** to allow this and similar requests until the conversation ends.
- **Always Allow** to allow it in this project without asking again.
- **Deny** to refuse.

Click **Review** or **Open Diff** to see a proposed change before you decide. To see or remove actions you always allow, run **AIS Agent: Manage Always-Allowed Actions** from the Command Palette (`Ctrl+Shift+P`).

### Undo the agent's changes

- **Undo Last Change** (the arrow at the top of the panel) restores the files the agent changed in its last turn.
- **Undo from Here** on any of your messages restores the files to how they were before that message. Click **Redo** to bring the changes back, or send a new message to continue from that point.

### Conversations

Each conversation keeps its own history. The home screen lists your most recent conversations. Click **History** at the top of the panel to see all of them by date, search them, and rename or delete one. The **Home** button to the left of the open conversation's name closes it and returns to the home screen; the conversation is kept, and you can open it again from **Recent** or **History**. The title bar also has buttons to undo its last change, rename it, or delete it.

### Choose a model

Click the model name under the prompt box, then pick a model or type to search. You can switch models in the middle of a conversation; the next turns use the new model. **Manage Models and Providers** at the bottom of the list opens Settings.

## Model providers

Click **Settings** at the top of the AIS Agent panel, or run **AIS Agent: Manage Model Providers**.

- The **Models** tab lists every model you can use, grouped by provider. Click **Use** to switch to one, or **Add Model** to add one.
- The **Providers** tab lists the connected providers, and has a **Connect** button for each popular service, gateway and local server.
- The **General** tab turns free models on or off, and opens project rules, always-allowed actions and the engine log.

- **Free Models** need no key. Prompts sent to them leave your computer and go to the model service. Turn them off with the setting **AIS Agent: Free Models**.
- **Add API Key** connects a service such as OpenRouter, NVIDIA NIM, Cline, Anthropic, OpenAI, Google, DeepSeek or Groq. The most used services are listed first.
- **Add OpenAI-Compatible** connects a gateway or a model server you run yourself, such as OmniRoute, LiteLLM, LM Studio, vLLM, llama.cpp, Jan or a self-hosted NVIDIA NIM. Pick one to fill in its usual address, or choose **Other Service** for any other.
- **Ollama** is found automatically when it runs on this computer, so its models need no key. Click **Refresh** after you start it.

Click **Test** on a provider to check that its key and address work. Keys are stored encrypted on this computer and passed only to the local AIS Agent engine.

## Project rules

Rules tell the agent how to work in a project, for example which commands run the tests or which coding style to follow. They live in an `AGENTS.md` file at the root of the project.

Click **Edit Project Rules** on the AIS Agent home screen or in **Settings > General**, or run **AIS Agent: Edit Project Rules**. If the file does not exist yet, AIS IDE opens a starting template for you to fill in and save.

## Editing code

Common keyboard shortcuts. On macOS, use `Cmd` in place of `Ctrl`.

| Action | Shortcut |
|---|---|
| Command Palette (every command) | `Ctrl+Shift+P` or `F1` |
| Go to a file by name | `Ctrl+P` |
| Find in the current file | `Ctrl+F` |
| Search in all files | `Ctrl+Shift+F` |
| Show or hide the terminal | ``Ctrl+` `` |
| Show or hide the side bar | `Ctrl+B` |
| Show or hide AIS Agent | `Ctrl+Alt+B` |
| Go to definition | `F12` |
| Rename a symbol | `F2` |
| Format the document | `Shift+Alt+F` |
| Add a cursor | `Alt+Click` |
| Comment out lines | `Ctrl+/` |
| Save | `Ctrl+S` |

To see and change all shortcuts, open **File > Preferences > Keyboard Shortcuts**.

## Extensions

Open the Extensions view from the activity bar (`Ctrl+Shift+X`) to add languages, themes, debuggers and tools. AIS IDE installs extensions from the Open VSX registry.

GitHub Copilot is included but hidden by default. To turn it on, open Settings and clear **Chat: Disable AI Features**.

## Settings

Open **File > Preferences > Settings** (`Ctrl+,`). Type in the search box to find a setting. Search for `aisAgent` to see the AIS Agent settings, such as free models and the Ollama address.

To change the colour theme, open **File > Preferences > Theme > Color Theme**.

## Troubleshooting

| Problem | What to try |
|---|---|
| The AIS Agent panel says the engine stopped or has an error | Click **Restart Engine** in the panel, or run **AIS Agent: Restart Engine**. |
| A provider's test fails | Check the key or address, then click **Test** again. For a local server, make sure it is running. |
| No models are listed | Open **Settings > Providers** and connect a provider, or turn on free models in **Settings > General**. |
| You need details for a bug report | Run **AIS Agent: Show Engine Log** and copy the relevant lines. |

## Getting help

- **Help > Report Issue** reports a bug or asks for a feature on the AIS IDE project page: <https://github.com/jaiganesh12101994/ais-ide/issues>
- The source code and releases are at <https://github.com/jaiganesh12101994/ais-ide>
