// 统一的内联图标（描边风格，随 currentColor）
const base = {
  width: 14,
  height: 14,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

export const CheckIcon = () => (
  <svg {...base}><path d="M2.5 8.5l3.5 3.5 7.5-8" /></svg>
)

export const XIcon = () => (
  <svg {...base}><path d="M4 4l8 8M12 4l-8 8" /></svg>
)

export const ImageOffIcon = () => (
  <svg {...base} width={32} height={32}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
    <path d="M1.5 11l3.5-3.5 3 3M9.5 9l2-2 3 3M2 2l12 12" />
  </svg>
)
