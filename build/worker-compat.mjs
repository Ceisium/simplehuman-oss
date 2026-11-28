// email-reply-parser's optional native RE2 loader is Node-only. Keep its
// maintained parser and built-in RegExp fallback; Workers cannot load RE2.
export function workerCompatibleSource(id, source) {
  if(!id.replaceAll('\\','/').endsWith('/email-reply-parser/dist/regex.js')) return null;
  const loader='const require = createRequire(import.meta.url);';
  if(!source.includes(loader)) throw new Error('Review the email-reply-parser Worker compatibility patch after this dependency update.');
  return source.replace('import { createRequire } from "module";','').replace(loader,
    'const require = () => { throw new Error("Native RE2 is unavailable in Workers."); };');
}
