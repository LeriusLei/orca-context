[![English](images/en.svg)](README.md) [![简体中文](images/zh-active.svg)](README.zh-CN.md)

# 上下文洞察 · Orca

![上下文洞察 · Orca](images/banner.jpg)

**这周哪次对话消耗的 Token 最多？** 点选日期，按用量排序，再打开对应会话，查看哪一次请求增长最多。

**[下载 v1.1.1](https://github.com/LeriusLei/orca-context/releases/latest)** · 截图使用模拟数据。

![近 7 天用量与 8 周活动图](preview.png)

### 从一天的用量追到一次请求

- **定位高峰。** 切换日期范围、工作区或会话，查看近期活动和用量分布。
- **拆解用量。** 读取本地记录后，可查看缓存命中、其余输入和输出，追踪工具调用、文件活动与上下文事件。
- **比较前后变化。** 在「趋势」里按步骤或轮次对比，再进「浏览器」或 DNA 视图查看记录片段。

![单个会话的用量、耗时与工具构成](images/detail.png)

宿主摘要按最后活跃日统计，本地明细按请求时间统计。费用只覆盖已记录价格或已设置费率的请求。累计 Token 和当前上下文占用是两个指标。

## 安装

在 Orca Desktop 1.4.299 或更高版本中，打开「设置 → 插件」，从 GitHub 添加下方仓库，检查权限并确认。切换到「工作区」，在右侧栏打开 **Context Insights**。右上角可切换中文和英文。

```text
https://github.com/LeriusLei/orca-context
```

**会话未归组？** 没有关联工作区的记录先按来源展示。选择「找回未关联的项目 → 匹配文件夹」，可临时按本机 Codex 日志首行里的项目文件夹归组，随时可以清除。

**隐私**　插件以你的系统账户权限运行，默认读取工作区、智能体状态和会话摘要。「读取此会话」会打开匹配的本机日志并显示片段。插件不会上传日志或调用模型。分享前请检查可见标题和内容。

[下载 ZIP](https://github.com/LeriusLei/orca-context/releases/download/v1.1.1/orca-context-1.1.1.zip) · [使用指南与数据范围](GUIDE.md)

---

[GPLv3](LICENSE) · [Inspired by dsh-context](https://github.com/bowenliang123/dsh-context) · [Multi-Agent Captain](https://github.com/LeriusLei/multi-agent-captain-for-orca)
