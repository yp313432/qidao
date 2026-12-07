export function QuoteBar({ text }: { text: string }) {
  return (
    <p className="w-fit max-w-full truncate px-1 text-xs leading-6 text-muted" aria-label={`引用：${text}`} title={text}>
      引用：{text}
    </p>
  );
}
