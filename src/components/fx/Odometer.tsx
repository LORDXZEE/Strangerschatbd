"use client";

/**
 * Number odometer: every digit is a rolling column. Reserved for the
 * monospace contexts: waiting clock, grace countdown.
 */
export function Odometer({ value }: { value: string }) {
  return (
    <span className="odo" aria-label={value}>
      {value.split("").map((char, index) => {
        if (char >= "0" && char <= "9") {
          const digit = Number(char);
          return (
            <span aria-hidden="true" key={`${index}-d`}>
              <span className="odo-digit">
                <span className="odo-strip" style={{ transform: `translateY(-${digit}em)` }}>
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <span key={n}>{n}</span>
                  ))}
                </span>
              </span>
            </span>
          );
        }
        return (
          <span key={`${index}-${char}`} aria-hidden="true">
            {char}
          </span>
        );
      })}
    </span>
  );
}
