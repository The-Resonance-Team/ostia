import { Header } from '@/components/layout/header';
import { Main } from '@/components/layout/main';

export default function HomePage() {
  return (
    <>
      <Header>
        <h1 className="text-sm font-medium">Ostia</h1>
      </Header>
      <Main>
        <h2 className="text-lg font-semibold">Control plane migration in progress</h2>
        <p className="text-muted-foreground mt-2 text-sm">
          Wave 1.1 establishes the independent repository and toolchain. Provider modules
          arrive in Waves 3-5.
        </p>
      </Main>
    </>
  );
}
