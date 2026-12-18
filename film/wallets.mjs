// What the films do with a wallet off camera.

export const STRAW = 100_000_000;
export const PASSPHRASE = "the crows sit still";

/** Makes a new wallet at the first start, and returns its 24 words. They are
 * read from the page, never shown, printed or written anywhere. */
export async function make(wallet) {
  await wallet.choose("Make a new wallet");
  await wallet.sees("These 24 words are your wallet.");
  const words = await wallet.run(
    `return [...document.querySelectorAll("section.words .word")].map((one) => one.textContent);`,
  );
  if (words.length !== 24) throw new Error(`${words.length} words on the page`);
  await wallet.choose("I wrote them down");
  await wallet.sees("Type three of your words.");
  for (const label of await wallet.all("label")) {
    await wallet.fill(label, words[Number(label.slice(5)) - 1]);
  }
  await wallet.choose("Check");
  await wallet.sees("Choose a passphrase.");
  for (const field of ["Passphrase", "The same again"]) await wallet.fill(field, PASSPHRASE);
  await wallet.press("Enter");
  await wallet.sees("Recent activity", 120);
  return words;
}

/** The wallet's current address, from Receive. */
export async function addressOf(wallet) {
  await wallet.open("Receive");
  await wallet.sees("All your addresses");
  return (await wallet.all("code.whole"))[0];
}

/** The input that a label names. */
export const field = (label) =>
  `const named = [...document.querySelectorAll("label")].find((one) => one.textContent === ${JSON.stringify(label)});
   return named && document.getElementById(named.htmlFor);`;
