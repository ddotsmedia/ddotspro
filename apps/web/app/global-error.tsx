"use client";

/** Shown when even the page frame fails, for example while the API is down. */
export default function GlobalError() {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "3rem 1.5rem" }}>
        <h1>Relay is not available right now</h1>
        <p>Try again in a minute.</p>
        <p lang="ar" dir="rtl">
          الموقع غير متاح الآن. حاول مجدداً بعد دقيقة.
        </p>
        <button type="button" onClick={() => location.reload()}>
          Try again
        </button>
      </body>
    </html>
  );
}
