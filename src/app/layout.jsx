import './globals.css';

export const metadata = {
  title: 'Western Wildlife Studio',
  description: 'The Quiet Interval wildlife production studio.',
};

export default function Layout({children}) {
  return <html lang="en"><body>{children}</body></html>;
}
