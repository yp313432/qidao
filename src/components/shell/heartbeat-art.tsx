const HEART = "M0-15C-14-40-47-35-47-9c0 25 25 41 47 61 22-20 47-36 47-61 0-26-33-31-47-6Z";
const HEART_VIEW_BOX = "-58 -58 116 116";

export function HeartbeatArt() {
  return (
    <div className="splash-art" aria-hidden="true">
      <div className="heartbeat">
        <div className="heartbeat-ring ring-outer">
          <svg viewBox="-112 -112 224 224" fill="none">
            <circle r="103" strokeWidth=".75" opacity=".32" />
            <circle r="106" pathLength="100" strokeWidth="2.3" strokeDasharray="19 20 33 28" strokeDashoffset="11" />
            <circle r="109" pathLength="100" strokeWidth=".85" strokeDasharray="15 26 21 38" strokeDashoffset="6" />
          </svg>
        </div>
        <div className="heartbeat-ring ring-middle">
          <svg viewBox="-112 -112 224 224" fill="none">
            <circle r="88" strokeWidth=".7" opacity=".27" />
            <circle r="91" pathLength="100" strokeWidth="1.6" strokeDasharray="24 34 13 29" strokeDashoffset="17" />
            <circle r="94" pathLength="100" strokeWidth=".8" strokeDasharray="14 34 23 29" strokeDashoffset="7" />
          </svg>
        </div>
        <div className="heartbeat-ring ring-inner">
          <svg viewBox="-112 -112 224 224" fill="none">
            <circle r="73" strokeWidth=".7" opacity=".35" />
            <circle r="75" pathLength="100" strokeWidth="1.9" strokeDasharray="35 12 20 33" strokeDashoffset="16" />
          </svg>
        </div>
        {["outer", "middle", "inner"].map((outline) => (
          <div className={`heartbeat-heart heart-outline outline-${outline}`} key={outline}>
            <svg viewBox={HEART_VIEW_BOX} fill="none"><path d={HEART} /></svg>
          </div>
        ))}
        <div className="heartbeat-heart heart-core">
          <svg viewBox={HEART_VIEW_BOX} fill="none">
            <defs>
              <linearGradient id="k-heart-outline-path-fill" x1="0" y1="0" x2="1" y2="1">
                <stop className="heart-light" />
                <stop className="heart-dark" offset="1" />
              </linearGradient>
            </defs>
            <path d={HEART} fill="url(#k-heart-outline-path-fill)" />
            <path className="heart-glint" d="M-36-13c4-10 14-15 23-12M-8-24l2 1" />
          </svg>
        </div>
        <svg className="heartbeat-ecg-layer" viewBox="0 0 400 244" fill="none">
          <defs>
            <linearGradient id="k-heart-ecg-ink" className="heartbeat-ink" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="400" y2="0">
              <stop stopOpacity="0" />
              <stop offset=".08" />
              <stop offset=".31" />
              <stop offset=".36" stopOpacity="0" />
              <stop offset=".64" stopOpacity="0" />
              <stop offset=".69" />
              <stop offset=".92" />
              <stop offset="1" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            className="heartbeat-ecg"
            stroke="url(#k-heart-ecg-ink)"
            d="M-8 123H23l6-3 6 3h3l4 5 7-20 6 27 6-12h23l6-4 6 4h3l4 6 7-25 6 32 7-13
               H270l5-4 6 4h4l4 5 7-24 6 31 7-12h18l6-4 6 4h4l4 5 7-20 6 27 7-12H408"
          />
        </svg>
      </div>
      <span className="splash-wordmark">Yisle</span>
    </div>
  );
}
