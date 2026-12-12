export function createMapHistory(limit = 50) {
  const entries = [];
  return {
    record(before, after) {
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      entries.push(before);
      if (entries.length > limit) entries.shift();
    },
    undo() {
      return entries.pop();
    },
    clear() {
      entries.length = 0;
    }
  };
}
