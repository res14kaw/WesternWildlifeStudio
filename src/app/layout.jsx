import './globals.css';
import './workflow.css';

export const metadata = {
  title: 'Western Wildlife Studio',
  description: 'Create, review and publish wildlife videos.',
};

export default function Layout({children}) {
  return <html lang="en"><body>{children}</body></html>;
}
