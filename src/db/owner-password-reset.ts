import { config } from "dotenv";

import { ensureDatabaseReady, getPgPool } from "@/db";
import {
  RECOVERY_PASSWORD_MIN_LENGTH,
  recoverOwnerPassword,
  validateRecoveryPassword,
} from "@/lib/owner-recovery";

// Pemulihan darurat password Owner. Dua cara (detail: docs/README_ADMIN.md "Owner lupa password"):
// 1. Owner di terminal VPS (interaktif, ketikan tersembunyi):
//      docker compose run --rm migrate node_modules/.bin/tsx src/db/owner-password-reset.ts --email <email-owner>
// 2. Workflow GitHub "Pemulihan Password Owner" (.github/workflows/owner-password-recovery.yml):
//      password dari GitHub Secret dikirim lewat STDIN dengan --password-stdin.
// Password tidak pernah lewat argumen atau env di VPS, dan tidak pernah dicetak.

config({ path: ".env.local", quiet: true });
config({ quiet: true });

async function readPasswordFromStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  // Hanya baris pertama; buang akhiran baris (\n / \r\n).
  return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0] ?? "";
}

function readEmailArg(argv: string[]) {
  const index = argv.indexOf("--email");
  if (index >= 0) return argv[index + 1] ?? "";
  const inline = argv.find((arg) => arg.startsWith("--email="));
  return inline ? inline.slice("--email=".length) : "";
}

/** Baca satu baris dari terminal tanpa menampilkan karakter yang diketik. */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const finish = (error?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n" || char === "\u0004") return finish();
        if (char === "\u0003") return finish(new Error("Dibatalkan."));
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " ") value += char;
      }
    };
    stdin.on("data", onData);
  });
}

let dbOpened = false;

async function closeDb() {
  if (!dbOpened) return;
  const client = getPgPool();
  if ("end" in client && typeof client.end === "function") {
    await client.end();
  } else if ("close" in client && typeof (client as { close: () => Promise<void> }).close === "function") {
    await (client as { close: () => Promise<void> }).close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const email = readEmailArg(argv).trim();
  if (!email) {
    throw new Error("Pakai: tsx src/db/owner-password-reset.ts --email <email-owner> [--password-stdin]");
  }

  console.log("Pemulihan password Owner — Garage OS");
  let password: string;
  let confirmation: string;
  if (argv.includes("--password-stdin")) {
    // Mode workflow GitHub: password satu baris dari stdin (bukan terminal).
    if (process.stdin.isTTY) {
      throw new Error("--password-stdin dipakai hanya bila password dikirim lewat pipe, bukan diketik.");
    }
    password = await readPasswordFromStdin();
    confirmation = password;
  } else {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error("Harus dijalankan di terminal interaktif (docker compose run, tanpa -T / tanpa pipe).");
    }
    console.log(`Password baru minimal ${RECOVERY_PASSWORD_MIN_LENGTH} karakter. Ketikan tidak ditampilkan.`);
    password = await promptHidden("Password baru      : ");
    confirmation = await promptHidden("Ulangi password baru: ");
  }
  const valid = validateRecoveryPassword(password, confirmation);
  if ("error" in valid) throw new Error(valid.error);

  await ensureDatabaseReady();
  dbOpened = true;
  const result = await recoverOwnerPassword(email, password);
  if ("error" in result) throw new Error(result.error);

  console.log(`Berhasil: password Owner ${result.maskedEmail} diganti.`);
  console.log("Semua sesi lama sudah keluar. Login lagi; sistem akan meminta ganti password, lalu kode 2FA seperti biasa.");
}

main()
  .then(() => 0)
  .catch((error: unknown) => {
    // Hanya pesan ringkas: tanpa stack/SQL, dan tidak pernah memuat password.
    console.error(`Gagal: ${error instanceof Error ? error.message : "kesalahan tidak dikenal"}`);
    return 1;
  })
  .then(async (code) => {
    await closeDb().catch(() => undefined);
    process.exit(code);
  });
