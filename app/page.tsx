import styles from '../styles/Home.module.css';

export default async function Page({ searchParams }: { searchParams: Promise<{ left?: string }> }) {
  const left = (await searchParams).left === '1';
  return (
    <main className={styles.main} data-lk-theme="default">
      <div className="header">
        <h1>Videollamadas</h1>
        <h2>
          {left
            ? 'Saliste de la llamada. Si fue sin querer, vuelve a abrir el enlace de tu correo.'
            : 'Para entrar a tu clase o asesoría, abre el enlace que te llegó por correo.'}
        </h2>
      </div>
    </main>
  );
}
