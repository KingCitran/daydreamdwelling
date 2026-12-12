// Standard construction dimensions (US residential defaults)
// Future: load from user account region settings
export const WALL_T = 0.375      // 4.5 inches — interior wall (2×4 stud + drywall)
export const WALL_T_EXT = 0.54   // 6.5 inches — exterior wall (2×6 stud + drywall)

// Unit system — 'imperial' (feet/inches) or 'metric' (meters/cm)
// Internally everything is stored in feet. Display converts.
export const UNIT_SYSTEMS = {
  imperial: { label: 'ft', factor: 1, symbol: "'", step: 0.5 },
  metric:   { label: 'm',  factor: 0.3048, symbol: 'm', step: 0.1 },
}

// Reduce a fraction to simplest form
function simplify(n, d) {
  const gcd = (a, b) => b === 0 ? a : gcd(b, a % b)
  const g = gcd(Math.abs(n), d)
  return [n / g, d / g]
}

export function formatDim(valueFt, system = 'imperial', precision = 16) {
  if (system === 'metric') {
    const m = valueFt * 0.3048
    return `${Math.round(m * 1000) / 1000}m`
  }
  // Imperial: feet, inches, and fractional inches to 1/16"
  const totalInches = valueFt * 12
  const wholeInches = Math.floor(totalInches)
  const fracInches = totalInches - wholeInches
  const feet = Math.floor(wholeInches / 12)
  const inches = wholeInches % 12
  // Snap fraction to nearest 1/precision
  const numer = Math.round(fracInches * precision)
  if (numer === 0 || numer === precision) {
    const adjIn = inches + (numer === precision ? 1 : 0)
    const adjFt = feet + (adjIn >= 12 ? 1 : 0)
    const finalIn = adjIn % 12
    if (finalIn === 0) return `${adjFt}'`
    return `${adjFt}'${finalIn}"`
  }
  const [sn, sd] = simplify(numer, precision)
  if (inches === 0 && feet === 0) return `${sn}/${sd}"`
  if (feet === 0) return `${inches}-${sn}/${sd}"`
  if (inches === 0) return `${feet}' ${sn}/${sd}"`
  return `${feet}'${inches}-${sn}/${sd}"`
}

// Parse user input — accepts: 22.5, 22'6", 22'6, 270", 22'6-1/2", 8-3/16", 6.7m
export function parseDimInput(input, system = 'imperial') {
  const s = String(input).trim()
  if (s.endsWith('m')) return parseFloat(s) / 0.3048
  // Fraction helper: "3/16" → 0.1875
  const parseFrac = (f) => { const p = f.split('/'); return p.length === 2 ? parseInt(p[0]) / parseInt(p[1]) : 0 }
  // Feet-inches with optional fraction: 22'6-1/2" or 22'6 1/2"
  const full = s.match(/^(\d+)'\s*(\d+)?(?:\s*[-\s]\s*(\d+\/\d+))?\s*"?$/)
  if (full) {
    const ft = parseInt(full[1])
    const inches = full[2] ? parseInt(full[2]) : 0
    const frac = full[3] ? parseFrac(full[3]) : 0
    return ft + (inches + frac) / 12
  }
  // Inches with fraction: 8-3/16" or just 3/16"
  const inFrac = s.match(/^(\d+)?(?:\s*[-\s]\s*)?(\d+\/\d+)\s*"?$/)
  if (inFrac) {
    const inches = inFrac[1] ? parseInt(inFrac[1]) : 0
    return (inches + parseFrac(inFrac[2])) / 12
  }
  // All inches: 270"
  if (s.endsWith('"') && !s.includes("'")) return parseFloat(s) / 12
  // Plain number: treat as feet
  const n = parseFloat(s)
  return isNaN(n) ? null : n
}
