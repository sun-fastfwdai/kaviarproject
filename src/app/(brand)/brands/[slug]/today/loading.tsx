/** Today while it loads: the same shape as the page — the day, Iris's line, the row of numbers, the list, the store — so nothing jumps. */
export default function Loading() {
  const row = (i: number) => (
    <div key={i} className="row g14" style={{ padding: "14px 16px", borderTop: i ? "1px solid var(--line)" : undefined }}>
      <div className="skel" style={{ width: 28, height: 28, borderRadius: 99 }} />
      <div className="col g6 fill"><div className="skel" style={{ width: `${46 - i * 6}%`, height: 12 }} /><div className="skel" style={{ width: `${64 - i * 5}%`, height: 10 }} /></div>
      <div className="skel" style={{ width: 120, height: 10 }} />
      <div className="skel" style={{ width: 84, height: 28, borderRadius: 8 }} />
    </div>);
  return (
    <>
      <header className="bar"><div className="skel" style={{ width: 140, height: 12 }} /></header>
      <div className="scroll" style={{ padding: "22px 24px 48px" }} aria-busy="true" aria-label="Loading Today">
        <div className="col g18">
          <div className="col g6"><div className="skel" style={{ width: 120, height: 24 }} /><div className="skel" style={{ width: 300, height: 12 }} /></div>
          <div className="skel" style={{ height: 40, borderRadius: 12 }} />
          <div className="card" style={{ overflow: "hidden" }}>
            <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}><div className="skel" style={{ width: 110, height: 12 }} /></div>
            <div className="today-kpis">{Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="col g8" style={{ padding: "14px 16px 12px", boxShadow: "1px 0 0 var(--line)" }}>
                <div className="skel" style={{ width: 70, height: 10 }} /><div className="skel" style={{ width: 96, height: 22 }} /><div className="skel" style={{ height: 22, borderRadius: 6 }} />
              </div>))}</div>
          </div>
          <div className="row g16"><div className="skel" style={{ width: 160, height: 12 }} /><div className="skel" style={{ width: 120, height: 12 }} /><div className="skel" style={{ width: 120, height: 12 }} /></div>
          <div className="card" style={{ overflow: "hidden" }}>
            <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--line)" }}><div className="skel" style={{ width: 90, height: 12 }} /></div>
            {[0, 1, 2, 3].map(row)}
          </div>
          <div className="skel" style={{ height: 44, borderRadius: 12 }} />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 12 }}>
            {[0, 1, 2, 3].map((i) => <div key={i} className="skel" style={{ height: 170, borderRadius: 18 }} />)}
          </div>
        </div>
      </div>
    </>
  );
}
