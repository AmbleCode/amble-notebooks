import type { PluginClientContext } from "@amble/plugin/client";
import { copyText } from "@amble/plugin/client/react-native";
import { NotebookPanel, NotebookScreen, clearModels } from "./client/index";
import { noteAttachments, sourceAttachments, sourcesSnapshot } from "./shared/actions";
import { deliverPrompt, sourcesCommandPrompt, transformCommandPrompt } from "./client/delivery";

export default function contribute(client: PluginClientContext) {
  const cleanup = [
    client.addWorkspacePanel({
      id: "notebooks",
      title: "Notebooks",
      icon: "NotebookPen",
      context: "workspace",
      locations: ["workspace", "explorer"],
      Component: NotebookPanel,
    }),
    client.addScreen({ id: "notebooks", title: "Amble Notebooks", Component: NotebookScreen }),
    client.addCommandCenterItem({
      id: "open-notebooks",
      title: "Open Notebooks",
      icon: "NotebookPen",
      keywords: ["notes", "markdown", "reference"],
      context: "workspace",
      onSelect({ openPanel }) {
        openPanel("notebooks");
      },
    }),
    client.addSlashCommand({
      name: "notebooks",
      description: "Open this workspace's notes",
      argumentHint: "",
      context: "agent",
      onSubmit({ openPanel }) {
        openPanel("notebooks");
      },
    }),
    client.addSlashCommand({
      name: "sources",
      description: "Ask a question over this workspace's research sources",
      argumentHint: "<question>",
      context: "agent",
      async onSubmit({ args, agent, composers }) {
        await deliverPrompt(sourcesCommandPrompt(args), composers({ agentId: agent.id }), copyText);
      },
    }),
    client.addSlashCommand({
      name: "transform",
      description: "Summarize, list key points, questions or a timeline of a source",
      argumentHint: "<summary|key-points|questions|timeline> [source]",
      context: "agent",
      async onSubmit({ args, agent, workspace, composers, rpc }) {
        const known = await rpc(sourcesSnapshot, {
          projectId: workspace.projectId,
          workspaceId: workspace.id,
        }).catch(() => null);
        const prompt = transformCommandPrompt(args, known?.sources ?? []);
        await deliverPrompt(prompt, composers({ agentId: agent.id }), copyText);
      },
    }),
    client.addAttachmentSource(noteAttachments),
    client.addAttachmentSource(sourceAttachments),
  ];
  return async () => {
    for (const remove of cleanup.toReversed()) await remove();
    await clearModels();
  };
}
