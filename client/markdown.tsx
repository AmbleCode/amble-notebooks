import { Lexer, type Token, type Tokens } from "./vendor/marked.esm.js";
import { useMemo, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { PluginTheme } from "@amble/plugin";
import { Button, type Styles } from "./ui";
import { toggleChecklist } from "./format";

function withPositionIds<T>(
  values: readonly T[],
  prefix: string,
): Array<{ id: string; position: number; item: T }> {
  return values.map((item, position) => ({ id: `${prefix}-${position}`, position, item }));
}

// Tokens only: no HTML execution, remote images, link navigation or WebView.
function inline(tokens: Token[], s: Styles): ReactNode[] {
  return withPositionIds(tokens, "inline").map(({ id: key, item: token }) => {
    switch (token.type) {
      case "strong":
        return (
          <Text key={key} style={{ fontWeight: "600" }}>
            {inline((token as Tokens.Strong).tokens, s)}
          </Text>
        );
      case "em":
        return (
          <Text key={key} style={{ fontStyle: "italic" }}>
            {inline((token as Tokens.Em).tokens, s)}
          </Text>
        );
      case "del":
        return (
          <Text key={key} style={{ textDecorationLine: "line-through" }}>
            {inline((token as Tokens.Del).tokens, s)}
          </Text>
        );
      case "codespan":
        return (
          <Text key={key} style={s.code}>
            {(token as Tokens.Codespan).text}
          </Text>
        );
      case "br":
        return "\n";
      case "image":
        return `[Image: ${(token as Tokens.Image).text}]`;
      case "link":
        return <Text key={key}>{inline((token as Tokens.Link).tokens, s)}</Text>;
      case "text":
        return token.tokens ? (
          <Text key={key}>{inline(token.tokens, s)}</Text>
        ) : (
          (token as Tokens.Text).text
        );
      default:
        return (token as Tokens.HTML).text ?? token.raw;
    }
  });
}
export function Markdown({
  markdown,
  onChange,
  theme,
  s,
}: {
  markdown: string;
  onChange(text: string): void;
  theme: PluginTheme;
  s: Styles;
}) {
  const blocks = useMemo(() => Lexer.lex(markdown, { gfm: true }), [markdown]);
  let offset = 0;
  const content = withPositionIds(blocks, "block").map(({ id: blockKey, item: block }) => {
    const start = offset;
    offset += block.raw.length;
    if (block.type === "space" || block.type === "def") return null;
    if (block.type === "code")
      return (
        <Text selectable key={blockKey} style={s.code}>
          {(block as Tokens.Code).text}
        </Text>
      );
    if (block.type === "list") {
      let position = start;
      const list = block as Tokens.List;
      return (
        <View key={blockKey} style={{ gap: 12 }}>
          {withPositionIds(list.items, "item").map(
            ({ id: itemKey, position: itemPosition, item }) => {
              const at = markdown.indexOf(item.raw, position);
              position = at < 0 ? position : at + item.raw.length;
              const line = at < 0 ? -1 : markdown.slice(0, at).split("\n").length - 1;
              const text = inline(Lexer.lexInline(item.text), s);
              if (item.task && line >= 0)
                return (
                  <View key={itemKey} style={[s.row, { flexWrap: "nowrap" }]}>
                    <Button
                      s={s}
                      theme={theme}
                      icon={item.checked ? "SquareCheck" : "Square"}
                      iconOnly
                      label={`${item.checked ? "Uncheck" : "Complete"} ${item.text}`}
                      onPress={() => onChange(toggleChecklist(markdown, line))}
                    />
                    <Text
                      style={[
                        s.body,
                        s.fill,
                        item.checked && { textDecorationLine: "line-through" },
                      ]}
                    >
                      {text}
                    </Text>
                  </View>
                );
              return (
                <Text key={itemKey} style={[s.body, { paddingLeft: 16 }]}>
                  {list.ordered ? `${Number(list.start) + itemPosition}. ` : "• "}
                  {text}
                </Text>
              );
            },
          )}
        </View>
      );
    }
    if (block.type === "heading" || block.type === "paragraph" || block.type === "text")
      return (
        <Text selectable key={blockKey} style={block.type === "heading" ? s.heading : s.body}>
          {inline(block.tokens ?? [], s)}
        </Text>
      );
    // Uncommon structures retain their exact source rather than hiding user content.
    return (
      <Text selectable key={blockKey} style={s.body}>
        {block.raw}
      </Text>
    );
  });
  return (
    <View style={{ gap: 12 }}>
      {content}
      {!markdown.trim() && (
        <Text style={s.muted}>Write a thought, a plan, or something to come back to.</Text>
      )}
    </View>
  );
}
