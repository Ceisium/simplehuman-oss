// Provider IDs and names stay unchanged. Legacy client bookkeeping is not a
// user label and must not leak into navigation, pickers or message badges.
export const visibleLabel = (label: { name: string; type?: string }) =>
  label.type !== "system" && !/^\[superhuman\](?:\/|$)/i.test(label.name);
export const labelName = (name: string) =>
  name.replace(/superhuman/gi, "Simplehuman");
