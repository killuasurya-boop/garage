import Link from "next/link";

export default function AccessDeniedPage() {
  return (
    <main className="mx-auto max-w-lg space-y-4 p-8">
      <h1 className="text-xl font-bold">Akses terbatas</h1>
      <p>Akun Anda tidak memiliki izin untuk membuka halaman ini. Hubungi Owner atau Manajer jika perlu.</p>
      <Link href="/os" replace className="underline">Buka beranda saya</Link>
    </main>
  );
}
