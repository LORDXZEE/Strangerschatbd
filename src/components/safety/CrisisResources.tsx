/**
 * Crisis resources rendered as plain stacked text blocks with hairlines.
 * No icons, no cards in boxes: the information itself leads.
 */
export function CrisisCard({ title, lines }: { title: string; lines: string[] }) {
  return (
    <section aria-label={title}>
      <h2>{title}</h2>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </section>
  );
}
