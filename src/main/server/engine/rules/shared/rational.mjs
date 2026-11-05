/** Exact decimal inputs and fractions; wire values stay ordinary serializable data. */
const gcd = (a, b) => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
};
function fraction(n, d = 1n) {
  if (!d) throw new RangeError('Zero denominator');
  if (d < 0n) { n = -n; d = -d; }
  const divisor = gcd(n, d);
  return { numerator: String(n / divisor), denominator: String(d / divisor) };
}
export function rational(value) {
  if (value?.numerator != null && value?.denominator != null)
    return fraction(BigInt(value.numerator), BigInt(value.denominator));
  if (!Number.isFinite(value)) throw new TypeError('Exact input must be finite');
  const [mantissa, exponent = '0'] = String(value).toLowerCase().split('e');
  const decimals = mantissa.split('.')[1]?.length ?? 0;
  const scale = decimals - Number(exponent);
  const digits = BigInt(mantissa.replace('.', ''));
  return scale >= 0 ? fraction(digits, 10n ** BigInt(scale)) : fraction(digits * 10n ** BigInt(-scale));
}
export function add(left, right) {
  const a = rational(left), b = rational(right);
  return fraction(BigInt(a.numerator) * BigInt(b.denominator) + BigInt(b.numerator) * BigInt(a.denominator),
    BigInt(a.denominator) * BigInt(b.denominator));
}
export const negate = value => {
  const a = rational(value);
  return fraction(-BigInt(a.numerator), BigInt(a.denominator));
};
export const subtract = (left, right) => add(left, negate(right));
export function divide(value, divisor) {
  const a = rational(value), b = rational(divisor);
  return fraction(BigInt(a.numerator) * BigInt(b.denominator), BigInt(a.denominator) * BigInt(b.numerator));
}
export const sum = values => values.reduce(add, rational(0));
export const number = value => {
  const a = rational(value);
  let n = BigInt(a.numerator);
  const sign = n < 0n ? -1 : 1;
  n = n < 0n ? -n : n;
  if (!n) return 0;
  const d = BigInt(a.denominator);
  let exponent = n.toString(2).length - d.toString(2).length;
  if (exponent >= 0 ? n < (d << BigInt(exponent)) : (n << BigInt(-exponent)) < d) exponent--;
  const quantum = Math.max(-1074, exponent - 52);
  const numerator = quantum < 0 ? n << BigInt(-quantum) : n;
  const denominator = quantum > 0 ? d << BigInt(quantum) : d;
  let mantissa = numerator / denominator;
  const remainder = numerator % denominator;
  if (remainder * 2n > denominator || remainder * 2n === denominator && mantissa % 2n) mantissa++;
  return sign * Number(mantissa) * 2 ** quantum;
};
