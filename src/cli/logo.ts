import pc from 'picocolors';

// Generated once with the "ANSI Shadow" figlet font and embedded, so there is no runtime dependency for a logo.
const LINES = [
  ' ██████╗ █████╗ ██████╗ ██████╗ ███████╗███████╗████████╗',
  '██╔════╝██╔══██╗██╔══██╗██╔══██╗██╔════╝██╔════╝╚══██╔══╝',
  '██║     ███████║██████╔╝██║  ██║███████╗█████╗     ██║   ',
  '██║     ██╔══██║██╔══██╗██║  ██║╚════██║██╔══╝     ██║   ',
  '╚██████╗██║  ██║██║  ██║██████╔╝███████║███████╗   ██║   ',
  ' ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═════╝ ╚══════╝╚══════╝   ╚═╝   ',
] as const;

// Light-to-dark gray ramp, top to bottom (truecolor when available, 256-colour grays otherwise).
const RAMP = [250, 247, 244, 241, 238, 236] as const;
const truecolor = /truecolor|24bit/i.test(process.env.COLORTERM || '');

export function logo(): string {
  if (!pc.isColorSupported) return LINES.join('\n');
  return LINES.map((l, i) => {
    const g = RAMP[Math.min(i, RAMP.length - 1)]!;
    return truecolor
      ? `\x1b[38;2;${g};${g};${g}m${l}\x1b[39m`
      : `\x1b[38;5;${232 + Math.min(23, Math.max(0, Math.round((g - 8) / 10)))}m${l}\x1b[39m`;
  }).join('\n');
}

export const LOGO_WIDTH: number = Math.max(...LINES.map(l => l.length));
