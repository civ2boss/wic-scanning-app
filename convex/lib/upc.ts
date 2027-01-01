function expandUpcE(upcE8: string): string {
  const ns = upcE8[0];
  const d1 = upcE8[1];
  const d2 = upcE8[2];
  const d3 = upcE8[3];
  const d4 = upcE8[4];
  const d5 = upcE8[5];
  const d6 = upcE8[6];
  const check = upcE8[7];

  let body: string;
  if (d6 === "0" || d6 === "1" || d6 === "2") {
    body = `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  } else if (d6 === "3") {
    body = `${ns}${d1}${d2}${d3}00000${d4}${d5}`;
  } else if (d6 === "4") {
    body = `${ns}${d1}${d2}${d3}${d4}00000${d5}`;
  } else {
    body = `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  }

  return `${body}${check}`;
}

export function normalizeUpc(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  const digits = String(raw).trim().replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.length === 4) return digits;
  if (digits.length === 5 && digits.startsWith("9")) return digits;
  if (digits.length === 13 && digits.startsWith("0")) return digits.slice(1);
  if (
    digits.length === 8 &&
    (digits.startsWith("0") || digits.startsWith("1"))
  ) {
    return expandUpcE(digits);
  }
  if (digits.length >= 6 && digits.length <= 11) {
    return digits.padStart(12, "0");
  }
  return digits;
}
