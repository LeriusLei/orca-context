[![English](images/en-active.svg)](README.md) [![简体中文](images/zh.svg)](README.zh-CN.md)

# Context Insights for Orca

![Context Insights](images/banner.jpg)

**Which session used the most tokens this week?** Pick a day, sort by usage and open the run that stands out. See what changed between requests without leaving your Orca workspace.

**[Download v1.1.1](https://github.com/LeriusLei/orca-context/releases/latest)** · Screenshots show sample data.

![Weekly token use and eight weeks of activity in the English sidebar](preview.png)

### From a busy day to one request

- **Spot a spike.** Explore seven days of usage and eight weeks of activity. Narrow the view to a workspace, day or session.
- **See what took space.** Open a local record to compare cached input, other input and output. Inspect tool calls, file activity and recorded context changes.
- **Compare two moments.** Switch between steps and turns in **Trend**, then use the **Browser** or DNA view to inspect recorded excerpts.

![Breakdown of an imported checkout session](images/detail.png)

Orca summaries count usage on the last active day. Local traces use request times. Costs cover requests with a price or configured rate. Cumulative tokens and current context size are different measurements.

## Install

In Orca Desktop 1.4.299 or later, open **Settings → Plugins** and add this GitHub repository. Review the permissions, then open **Workspaces → Context Insights** in the right sidebar. Use the top-right language button for English or Chinese.

```text
https://github.com/LeriusLei/orca-context
```

**Missing a project?** Sessions without a workspace are grouped by agent. Choose **Find unlinked projects → Match folders** to match local Codex session headers to folders. Clear the matches at any time.

**Privacy** · The worker runs with your account’s permissions and reads workspace, agent and session summaries. **Read this session** opens a matching local log and displays excerpts. The plugin makes no model calls and uploads no logs. Check visible text before sharing.

[Download ZIP](https://github.com/LeriusLei/orca-context/releases/download/v1.1.1/orca-context-1.1.1.zip) · [Usage guide and data limits](GUIDE.md)

---

[GPLv3](LICENSE) · [Inspired by dsh-context](https://github.com/bowenliang123/dsh-context) · [Multi-Agent Captain](https://github.com/LeriusLei/multi-agent-captain-for-orca)
