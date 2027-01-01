/**
 * Renders chemical formulas like "I3−" safely in React JSX without dangerouslySetInnerHTML.
 */
export function FormattedTitle({ text }) {
  if (!text || !text.includes('I3−')) return text;
  const parts = text.split('I3−');
  return parts.map((part, idx) => (
    <span key={idx}>
      {part}
      {idx < parts.length - 1 && (
        <>
          I<sub>3</sub>
          <sup>&minus;</sup>
        </>
      )}
    </span>
  ));
}
