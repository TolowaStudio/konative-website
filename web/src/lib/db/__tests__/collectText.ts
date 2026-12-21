/**
 * Flatten the text of a React element tree returned by an async server component.
 *
 * With `{ renderComponents: true }`, synchronous function components (e.g. a local
 * `ScoreBar`) are invoked with their props so text they render from props such as
 * `label` is collected too. Without it, such text is invisible, which makes
 * `not.toContain(label)` assertions vacuous.
 */
export function collectText(
  node: unknown,
  out: string[] = [],
  opts: { renderComponents?: boolean } = {},
): string[] {
  if (node == null || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((child) => collectText(child, out, opts));
    return out;
  }
  const props = (node as { props?: Record<string, unknown> }).props;
  const type = (node as { type?: unknown }).type;
  if (opts.renderComponents && props && typeof type === "function") {
    const rendered = (type as (p: Record<string, unknown>) => unknown)(props);
    if (!(rendered instanceof Promise)) return collectText(rendered, out, opts);
  }
  if (props) {
    collectText(props.children, out, opts);
    // Client components receive their data as props rather than children.
    for (const [key, value] of Object.entries(props)) {
      if (key !== "children" && (Array.isArray(value) || (value && typeof value === "object"))) {
        out.push(JSON.stringify(value));
      }
    }
  }
  return out;
}
