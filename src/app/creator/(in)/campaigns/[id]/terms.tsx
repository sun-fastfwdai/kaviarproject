/** Agreement words, one paragraph per term. A "Label: text" paragraph shows its label in bold. */
export function AgreementText({ body }: { body: string }) {
  const parts = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className="cr-agree-text">
      {parts.map((p, i) => {
        const m = /^([A-Z][A-Za-z' ]{1,30}):\s+([\s\S]+)$/.exec(p);
        return m
          ? <p key={i}><b>{m[1]}</b>{m[2]}</p>
          : <p key={i}>{p}</p>;
      })}
    </div>
  );
}
