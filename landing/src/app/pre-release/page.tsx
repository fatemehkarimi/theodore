import type { Metadata } from 'next';
import { dependencies } from '../../../package.json';
import { PreviewEditor } from './PreviewEditor';
import styles from './page.module.css';

const metadata: Metadata = {
  title: 'Editor preview | theodore-js',
  alternates: { canonical: '/pre-release' },
  robots: { index: false, follow: false },
};

export default function PreReleasePage() {
  return (
    <main className="min-h-screen bg-gradient-to-br from-violet-50 via-white to-purple-50">
      <div className={styles.preview}>
        <h1 className="landing-home-brand">
          <span aria-hidden="true">😊</span>
          <span>theodore-js</span>
          <span className="landing-version-badge">
            v{dependencies['theodore-js']}
          </span>
        </h1>
        <PreviewEditor />
      </div>
    </main>
  );
}

export { metadata };
