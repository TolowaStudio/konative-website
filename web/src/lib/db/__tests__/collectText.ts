/** Flatten the text of a React element tree returned by an async server component. */
export function collectText(node: unknown, out: string[] = []): string[] {
  if (node == null || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => collectText(child, out));
    return out;
  }
  const props = (node as { props?: Record<string, unknown> }).props;
  if (props) {
    collectText(props.children, out);
    // Client components receive their data as props rather than children.
    for (const [key, value] of Object.entries(props)) {
      if (key !== "children" && (Array.isArray(value) || (value && typeof value === "object"))) {
        out.push(JSON.stringify(value));
      }
    }
  }
  return out;
}
