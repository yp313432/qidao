export function HeartbeatArt() {
  return (
    <div className="splash-art" aria-hidden="true">
      <svg className="heartbeat" viewBox="0 0 400 244" fill="none">
        <defs>
          <path
            id="k-heart-outline-path"
            d="M0-15C-14-40-47-35-47-9c0 25 25 41 47 61 22-20 47-36 47-61 0-26-33-31-47-6Z"
          />
          <linearGradient
            id="k-heart-ecg-ink"
            className="heartbeat-ink"
            gradientUnits="userSpaceOnUse"
            x1="0"
            y1="0"
            x2="400"
            y2="0"
          >
            <stop stopOpacity="0" />
            <stop offset=".08" />
            <stop offset=".31" />
            <stop offset=".36" stopOpacity="0" />
            <stop offset=".64" stopOpacity="0" />
            <stop offset=".69" />
            <stop offset=".92" />
            <stop offset="1" stopOpacity="0" />
          </linearGradient>
          <linearGradient
            id="k-heart-outline-path-fill"
            x1="0"
            y1="0"
            x2="1"
            y2="1"
            gradientUnits="objectBoundingBox"
          >
            <stop className="heart-light" />
            <stop className="heart-dark" offset="1" />
          </linearGradient>
        </defs>
        <g className="heartbeat-rings" transform="translate(200 111)">
          <g className="heartbeat-ring ring-outer">
            <circle r="103" strokeWidth=".75" opacity=".32" />
            <circle
              r="106"
              pathLength="100"
              strokeWidth="2.3"
              strokeDasharray="19 20 33 28"
              strokeDashoffset="11"
            />
            <circle
              r="109"
              pathLength="100"
              strokeWidth=".85"
              strokeDasharray="15 26 21 38"
              strokeDashoffset="6"
            />
          </g>
          <g className="heartbeat-ring ring-middle">
            <circle r="88" strokeWidth=".7" opacity=".27" />
            <circle
              r="91"
              pathLength="100"
              strokeWidth="1.6"
              strokeDasharray="24 34 13 29"
              strokeDashoffset="17"
            />
            <circle
              r="94"
              pathLength="100"
              strokeWidth=".8"
              strokeDasharray="14 34 23 29"
              strokeDashoffset="7"
            />
          </g>
          <g className="heartbeat-ring ring-inner">
            <circle r="73" strokeWidth=".7" opacity=".35" />
            <circle
              r="75"
              pathLength="100"
              strokeWidth="1.9"
              strokeDasharray="35 12 20 33"
              strokeDashoffset="16"
            />
          </g>
        </g>
        <g transform="translate(200 106)">
          <use className="heart-outline outline-outer" href="#k-heart-outline-path" />
          <use className="heart-outline outline-middle" href="#k-heart-outline-path" />
          <use className="heart-outline outline-inner" href="#k-heart-outline-path" />
          <g className="heart-core">
            <use href="#k-heart-outline-path" fill="url(#k-heart-outline-path-fill)" />
            <path className="heart-glint" d="M-36-13c4-10 14-15 23-12M-8-24l2 1" />
          </g>
        </g>
        <path
          className="heartbeat-ecg"
          pathLength="100"
          stroke="url(#k-heart-ecg-ink)"
          d="M-8 123H23l6-3 6 3h3l4 5 7-20 6 27 6-12h23l6-4 6 4h3l4 6 7-25 6 32 7-13
             H270l5-4 6 4h4l4 5 7-24 6 31 7-12h18l6-4 6 4h4l4 5 7-20 6 27 7-12H408"
        />
      </svg>
      <span className="splash-wordmark">Yisle</span>
    </div>
  );
}
