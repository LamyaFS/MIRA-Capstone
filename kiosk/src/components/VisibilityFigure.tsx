import { JOINT_KEYS, type JointKey, type JointVisibility } from '../monitoring/jointVisibility';

const POINTS: Record<JointKey, [number, number]> = {
  left_shoulder: [68, 82],
  right_shoulder: [132, 82],
  left_elbow: [50, 130],
  right_elbow: [150, 130],
  left_wrist: [40, 178],
  right_wrist: [160, 178],
  left_hip: [80, 170],
  right_hip: [120, 170],
  left_knee: [76, 228],
  right_knee: [124, 228],
  left_ankle: [72, 284],
  right_ankle: [128, 284],
};

const BONES: [JointKey, JointKey][] = [
  ['left_shoulder', 'right_shoulder'],
  ['left_shoulder', 'left_elbow'],
  ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'],
  ['right_elbow', 'right_wrist'],
  ['left_shoulder', 'left_hip'],
  ['right_shoulder', 'right_hip'],
  ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'],
  ['left_knee', 'left_ankle'],
  ['right_hip', 'right_knee'],
  ['right_knee', 'right_ankle'],
];

const LABELS: Record<JointKey, string> = {
  left_shoulder: 'left shoulder',
  right_shoulder: 'right shoulder',
  left_elbow: 'left elbow',
  right_elbow: 'right elbow',
  left_wrist: 'left wrist',
  right_wrist: 'right wrist',
  left_hip: 'left hip',
  right_hip: 'right hip',
  left_knee: 'left knee',
  right_knee: 'right knee',
  left_ankle: 'left ankle',
  right_ankle: 'right ankle',
};

function Marker({ x, y, state }: { x: number; y: number; state: boolean | null }) {
  if (state === true) {
    return (
      <g className="vis-joint vis-joint-on">
        <circle cx={x} cy={y} r={13} />
        <path d={`M ${x - 6} ${y} l 4 5 l 8 -10`} className="vis-mark" />
      </g>
    );
  }
  if (state === false) {
    return (
      <g className="vis-joint vis-joint-off">
        <circle cx={x} cy={y} r={13} />
        <path d={`M ${x - 5} ${y - 5} l 10 10 M ${x + 5} ${y - 5} l -10 10`} className="vis-mark" />
      </g>
    );
  }
  return (
    <g className="vis-joint vis-joint-unknown">
      <circle cx={x} cy={y} r={11} />
    </g>
  );
}

export function VisibilityFigure({ visibility, size }: { visibility: JointVisibility; size: 'large' | 'small' }) {
  const seen = JOINT_KEYS.filter((key) => visibility.joints[key] === true).length;
  const missing = JOINT_KEYS.filter((key) => visibility.joints[key] === false).map((key) => LABELS[key]);
  const label = missing.length > 0 ? `Camera sees ${seen} of 12 joints. Not seen: ${missing.join(', ')}.` : `Camera sees ${seen} of 12 joints.`;
  return (
    <svg className={`vis-figure vis-figure-${size}`} viewBox="0 0 200 310" role="img" aria-label={label}>
      <circle cx={100} cy={40} r={22} className="vis-head" />
      <line x1={100} y1={62} x2={100} y2={82} className="vis-bone" />
      {BONES.map(([a, b]) => (
        <line key={`${a}-${b}`} x1={POINTS[a][0]} y1={POINTS[a][1]} x2={POINTS[b][0]} y2={POINTS[b][1]} className="vis-bone" />
      ))}
      {JOINT_KEYS.map((key) => (
        <Marker key={key} x={POINTS[key][0]} y={POINTS[key][1]} state={visibility.joints[key]} />
      ))}
    </svg>
  );
}

export function VisibilityPanel({ visibility, hint, ready, size }: { visibility: JointVisibility | null; hint: string | null; ready: boolean; size: 'large' | 'small' }) {
  if (!visibility) return null;
  return (
    <section className={`vis-panel vis-panel-${size} ${ready ? 'vis-panel-ready' : ''}`} aria-label="What the camera can see">
      <VisibilityFigure visibility={visibility} size={size} />
      {hint ? (
        <p className={`vis-hint ${ready ? 'vis-hint-ready' : ''}`} role="status" aria-live="polite">
          {hint}
        </p>
      ) : null}
    </section>
  );
}
