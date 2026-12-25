import { platformTouch } from './touch-platform';

/**
 * The page and its navigation share one base tone. Cards lift one step from it.
 * Inputs sit inside the card in light mode and one step above it in dark mode.
 */
export const designColors = {
  dark: {
    header: '#08080a',
    paper: '#08080a',
    shade: '#00000099',
    weak: '#2a2a2d',
    workspace: '#08080a',
    workspaceCard: '#171719',
    card: '#171719',
    well: '#242426',
    overlay: '#1e1e21',
    raised: '#303033',
    choice: '#303033',
    ink: '#f3f3f5',
    secondary: '#b6b7be',
    muted: '#a5a5ac',
    faint: '#939399',
    subtle: '#242426',
    line: '#36363a',
    boundary: '#939399',
    solid: '#f5f5f6',
    onSolid: '#131316',
    tint: '#f5f5f6',
    onTint: '#131316',
    tintSurface: '#303033',
    signal: '#ff9161',
    ready: '#69d9bb',
    danger: '#ff7467',
    dangerSolid: '#f7898b',
    onDanger: '#200d10',
    disabled: '#77777d',
    warning: '#efb757',
    onWarning: '#131316',
    media: '#000000',
    onMedia: '#ffffff',
  },
  light: {
    header: '#f8f8f9',
    paper: '#f8f8f9',
    shade: '#16171b42',
    weak: '#e8e8eb',
    workspace: '#f8f8f9',
    workspaceCard: '#ffffff',
    card: '#ffffff',
    well: '#f0f0f2',
    overlay: '#ffffff',
    raised: '#e9eaed',
    choice: '#ffffff',
    ink: '#17181a',
    secondary: '#555861',
    muted: '#64666d',
    faint: '#75787f',
    subtle: '#e9eaed',
    line: '#dedfe4',
    boundary: '#75787f',
    solid: '#19191c',
    onSolid: '#ffffff',
    tint: '#19191c',
    onTint: '#ffffff',
    tintSurface: '#e9eaed',
    signal: '#c34e16',
    ready: '#086751',
    danger: '#b42419',
    dangerSolid: '#bd343e',
    disabled: '#898990',
    onDanger: '#ffffff',
    warning: '#865700',
    onWarning: '#ffffff',
    media: '#000000',
    onMedia: '#ffffff',
  },
};
export type DesignMode = keyof typeof designColors;
export type DesignColors = typeof designColors.light;
// Each print uses the same paper, silk, midtone, ink and highlight across themes.
// These are illustration pigments, never semantic controls or text colors.
export const printPalettes = [
  ['#e4e5e4', '#a2b7c9', '#4e7399', '#203c62', '#fff2de'],
  ['#efe2ce', '#dcad91', '#b46650', '#612e34', '#fff0c9'],
  ['#e4ece2', '#a8c7bd', '#518b87', '#163e49', '#fff1ce'],
  ['#efe7df', '#ccc2cf', '#8e86aa', '#3c405e', '#fff7e4'],
  ['#f0e8dc', '#dfc494', '#ba884e', '#6d442d', '#fff7d7'],
  ['#e6ebee', '#adbcca', '#798ba0', '#363e54', '#f5f3ed'],
  ['#e7e9d8', '#c2caac', '#829676', '#354e45', '#fff5d6'],
] as const;

export const designTokens = {
  studio: {
    // Identity artwork uses a 36-unit grid.
    markOutline: 2.3,
    markPlus: 1.8,
    gap: 14,
    corner: 18,
    captionInset: 15,
    etching: 0.52,
    printShadow: '#0a0d15',
    shadowTop: '55%',
    pinInk: '#15161a',
    title: { fontSize: 29, lineHeight: 33, letterSpacing: -1.22 },
    longTitle: { fontSize: 26, lineHeight: 30, letterSpacing: -1.09 },
    shortTitle: { fontSize: 23, lineHeight: 27, letterSpacing: -0.96 },
    compact: { fontSize: 15, lineHeight: 20, letterSpacing: -0.38 },
  },
  space: [4, 8, 12, 16, 20, 24, 32] as const,
  article: {
    leading: 25.28,
    paragraph: 15,
    beforeHeading: 22,
    afterHeading: 11,
    heading: { fontSize: 20, lineHeight: 26 },
  },
  instructions: { min: 116, max: 200, fraction: 0.24 },
  segments: { edge: 1, gap: 3, inset: 4 },
  message: {
    height: 192,
    paddingY: 29,
    paddingX: 18,
    gap: 11,
    measure: 244,
    title: { fontSize: 19, lineHeight: 24, letterSpacing: -0.5 },
  },
  gallery: { gap: 6, day: 43, radius: 12, actionWidth: 120, outline: 2, outlineGap: 1 },
  print: {
    radius: 18,
    mini: 68,
    miniRadius: 11,
    ticketWidth: 22,
    ticketHeight: 26,
    ticketRadius: 5,
    ticketPhotoRadius: 3,
    rowGap: 14,
    rowY: 11,
    rowLeading: 19.5,
    rowTiny: 9,
    viewerButton: 48,
    viewerPadding: 19,
    viewerType: { fontSize: 15, lineHeight: 20, letterSpacing: -0.18 },
    taskTrack: 3,
    taskGap: 7,
    chipY: 7,
    coverY: 5,
    sourceGap: 18,
    metaGap: 3,
  },
  radius: {
    small: 8,
    choice: 16,
    choiceThumb: 12,
    control: 14,
    panel: 19,
    large: 20,
    sheet: 30,
    pill: 999,
  },
  /** `touch` is the platform's target: 44 pt on iOS and web, 48 dp on Android (`touch-platform`). */
  height: { small: 30, control: 36, touch: platformTouch.target, search: 46, field: 52, action: 54 },
  /**
   * Modal sheets: the grabber zone, the gap kept above a sheet at its tallest, and on a regular-width
   * window (from `regularBreakpoint`) the sheet's width, centred. The grabber draws 16 pt and the centred hit area
   * extends over the title while staying clear of Back, Close and trailing controls.
   */
  sheet: {
    tallFraction: 0.87,
    clearance: 6,
    option: 58,
    previewWidth: 44,
    previewHeight: 54,
    handleHeight: platformTouch.handle,
    indicatorWidth: 34,
    dragWidth: 64,
    tabletGutter: 26,
    title: { fontSize: 21, lineHeight: 26, letterSpacing: -0.86 },
    closeDisk: 32,
    indicatorHeight: 4,
    topGap: 16,
    regularBreakpoint: 768,
    regularWidth: 540,
  },
  /**
   * What sits inside a sheet: the identity tile (regular and compact), a property
   * list's label column, a two-line item row and its mono index column, a skeleton bar, the progress bar and
   * the lines a code block previews.
   */
  sheetContent: {
    tile: 44,
    compactTile: 36,
    labelColumn: 88,
    itemRow: 52,
    indexColumn: 22,
    skeletonHeight: 10,
    skeletonWidth: 64,
    progressBar: 3,
    previewRows: 6,
    previewLines: 8,
    capsTracking: 0.6,
  },
  /** Toasts fill the phone's width up to `maxWidth` (tablets), and clamp their lines so the box always holds them. */
  toast: { maxWidth: 480, titleLines: 2, messageLines: 4 },
  slider: { editingWidth: 67, calibratedWidth: 76, readoutMinWidth: 56, readoutCharacterWidth: 8 },
  /** `attachment`: a tile in the composer's tray; `sentImage`: an image above a message you sent. */
  chat: {
    inputLines: 4,
    messageGap: 24,
    sourceWidth: 64,
    attachment: 68,
    welcome: { fontSize: 25, lineHeight: 30, letterSpacing: -1.1 },
    orderPlate: 23,
    sentImage: 96,
    /** The composer's box: round at one line (its controls plus its inset). */
    composerRadius: 26,
    /** The square inside Stop. */
    stopMark: 10,
  },
  /** A popover menu (the conversation title's): fixed width, an inset around its rows, and its lift. */
  menu: {
    width: 236,
    inset: 6,
    shadow: { shadowOpacity: 0.2, shadowRadius: 16, shadowOffset: { width: 0, height: 12 }, elevation: 8 },
  },
  navigation: {
    height: 52,
    lift: 1,
    topGap: 2,
    compactHeight: 50,
    compactWidth: 370,
    shortWindow: 530,
    backOutset: 9,
    contentGap: 11,
  },
  sidebar: {
    width: 218,
    side: 13,
    titleTop: 22,
    titleEnd: 23,
    icon: 21,
    cover: 312,
    panelInset: 84,
    content: 620,
    inspector: 360,
    title: { fontSize: 20, lineHeight: 24, letterSpacing: -0.9 },
    item: { fontSize: 15, lineHeight: 20, letterSpacing: -0.27 },
  },
  gutter: 21,
  layout: {
    label: 4,
    related: 8,
    list: 8,
    field: 12,
    inset: 16,
    section: 24,
    gutter: 21,
    tabletGutter: 30,
    rowX: 12,
    rowY: 10,
    badgeX: 6,
    badgeY: 2,
    joined: 0,
    status: 6,
    /** Icon-to-label gap inside a labelled button; the icon slot is sized to the icon, so this is the visible gap. */
    iconLabel: 6,
  },
  font: {
    sans: 'InterRegular',
    medium: 'InterMedium',
    semibold: 'InterSemiBold',
    bold: 'InterBold',
    sansItalic: 'IBMPlexSansItalic',
    mediumItalic: 'IBMPlexSansMediumItalic',
    semiboldItalic: 'IBMPlexSansSemiBoldItalic',
    boldItalic: 'IBMPlexSansBoldItalic',
    title: 'InterSemiBold',
    titleSemibold: 'InterSemiBold',
    italic: 'IBMPlexSansItalic',
    /** Commands, ids, addresses, counts and costs. SemiBold also stands in for bold. */
    mono: 'IBMPlexMono',
    monoMedium: 'IBMPlexMonoMedium',
    monoSemibold: 'IBMPlexMonoSemiBold',
  },
  /** UIKit's UIFont resolves PostScript names, rather than Expo's RN aliases. */
  nativeFont: { sans: 'Inter24pt-Regular', medium: 'Inter24pt-Medium' },
  /** `prose` is conversation text: agent replies, your messages and the composer. */
  type: { display: 32, title: 22, heading: 17, section: 16, prose: 16, body: 16, label: 14, metadata: 13, micro: 11 },
  /** Line height paired with each type size. */
  leading: {
    display: 36,
    title: 28,
    heading: 22,
    section: 22,
    prose: 24,
    body: 22,
    label: 20,
    metadata: 17,
    micro: 16,
  },
  tracking: {
    display: -1.6,
    title: -0.8,
    heading: -0.48,
    section: -0.36,
    prose: -0.19,
    body: -0.25,
    label: -0.14,
    metadata: -0.06,
    micro: 0,
  },
  card: {
    title: { fontSize: 16, lineHeight: 22, fontWeight: '600', letterSpacing: -0.36 },
    summaryGap: 16,
    meterWidth: 28,
  },
  /** Compact node editor: roles stay stable across custom and schema-driven nodes. */
  node: {
    roomyHeight: 730,
    row: 65,
    controlWidth: 152,
    narrowControlWidth: 142,
    controlRadius: 12,
    controlInset: 3,
    pairedHeight: 48,
    choiceStroke: 1.5,
    swatch: 26,
    colors: ['#182A3F', '#426680', '#68A299', '#F2C17D', '#DC7652', '#F3ECDF'],
    controlText: { fontSize: 16, lineHeight: 21, letterSpacing: -0.35 },
    modeText: { fontSize: 13, lineHeight: 18, letterSpacing: -0.16 },
    short: 54,
    group: 56,
    indent: 25,
    header: { fontSize: 20, lineHeight: 25, letterSpacing: -0.7 },
    title: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
    label: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
    body: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
    hint: { fontSize: 12, lineHeight: 17, fontWeight: '400' },
    inset: 12,
    cardGap: 8,
    headerGap: 8,
    fieldGap: 12,
    labelGap: 4,
    inlineGap: 8,
    promptHeight: 88,
    promptPad: 13,
    promptChrome: 156,
    prompt: { fontSize: 16, lineHeight: 23, letterSpacing: -0.25 },
    fullPrompt: { fontSize: 17, lineHeight: 26, letterSpacing: -0.25 },
    shortScreen: 640,
    imageHeight: 160,
    mediaWidth: 100,
    mediaHeight: 125,
  },
  /** Icon sizes on the 24-unit grid; stroke follows via iconStroke. */
  icon: {
    studio: 29,
    message: 34,
    pin: 19,
    pinHeader: 21,
    indicator: 9,
    micro: 12,
    small: 14,
    control: 16,
    medium: 18,
    large: 20,
    nav: 22,
    hero: 24,
    display: 40,
  },
  /**
   * Durations (ms). `enter`/`exit` move full-screen surfaces in and out, such as the media viewer's zoom. The
   * interaction standard adds: `settle`, how long a row that is about to move
   * away keeps its verdict before it goes; `stagger`, the step between the first three secondary elements of one
   * batch (never an action); `feedbackHold`, how long an in-place receipt (Copied) reads; `undoWindow`, how long
   * an undo stays offered; `hapticGap`, the least time between two selection ticks while dragging.
   */
  motion: {
    fast: 160,
    base: 200,
    press: 145,
    select: 225,
    progress: 240,
    exposeWork: 315,
    returnWork: 305,
    taskProgress: 94,
    awaitTurn: 1400,
    enter: 280,
    exit: 240,
    spin: 1000,
    breathe: 2800,
    settle: 160,
    stagger: 32,
    feedbackHold: 1500,
    undoWindow: 5000,
    hapticGap: 80,
  },
  /**
   * Cubic-bézier control points for `Easing.bezier`: arrivals decelerate into
   * place, departures accelerate away. No overshoot anywhere.
   */
  easing: {
    enter: [0.2, 0, 0, 1],
    exit: [0.4, 0, 1, 1],
    /** In-out, for swaps in place: a label changing, a selection sliding between chips (`TransitionView`'s default). */
    standard: [0.455, 0.03, 0.515, 0.955],
  },
  /** `badge` is the media scrim behind light labels; dense enough for onMedia text over a white frame. */
  /**
   * `toastTint` holds a glass toast's own surface over whatever is behind it, so it doesn't turn grey over
   * a sheet's dimmed backdrop and an app bar's title can't read through it (0.6 let it show in Dark).
   * `frost` is the web's frosted surface: `overlay` at this opacity over a blurred backdrop, dense enough for
   * ink even over the opposite extreme (white in dark mode, black in light; checked by lint:colors).
   * `inert` steps the Run list's other cards back while a prompt is focused.
   */
  /**
   * Press: a solid surface fades to `pressed`; a transparent control shows an `ink` wash at `pressWash` under its
   * glyph or text; media keeps its image and draws an inner edge, `onMedia` at `mediaEdge` with a `media` line at
   * `mediaInnerEdge` inside it.
   */
  opacity: {
    pressed: 0.84,
    workflowTitleStart: 0.65,
    workflowPrintStart: 0.75,
    pressWash: 0.14,
    mediaEdge: 0.72,
    mediaInnerEdge: 0.48,
    disabled: 0.4,
    scrim: 0.5,
    badge: 0.64,
    toastTint: 0.9,
    frost: 0.72,
    inert: 0.3,
  },
} as const;
export type TypeSize = keyof typeof designTokens.type;
export type IconSize = (typeof designTokens.icon)[keyof typeof designTokens.icon];
/** Legacy component size names resolve to the same pixel tokens as direct Portal icons. */
export const iconSizes = {
  '2xs': designTokens.icon.micro,
  xs: designTokens.icon.small,
  sm: designTokens.icon.control,
  md: designTokens.icon.medium,
  lg: designTokens.icon.large,
  xl: designTokens.icon.hero,
  display: designTokens.icon.display,
} as const;
/** Portal paths use a 24-unit viewBox. Compensate once for viewport scaling:
 * 14pt metadata paints at 1.25pt; controls at 1.5pt; large state glyphs stay quiet.
 * Passing a smaller stroke for a smaller viewport would shrink it twice.
 */
export const iconStroke = (size: number) => {
  const paintedStroke = size <= 14 ? 1.25 : size <= 20 ? 1.5 : size <= 24 ? 1.75 : 2;
  return (paintedStroke * 24) / size;
};
