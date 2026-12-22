import type { PluginClientContext } from "@amble/plugin/client";
import { NotebookPanel, NotebookScreen, clearModels } from "./client/index";
import { noteAttachments } from "./shared/actions";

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
    client.addAttachmentSource(noteAttachments),
  ];
  return async () => {
    for (const remove of cleanup.toReversed()) await remove();
    await clearModels();
  };
}
