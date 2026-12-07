import {createRoot} from 'react-dom/client';
import Studio from '../../src/app/page.jsx';
import {StudioErrorBoundary} from '../../src/app/diagnostics-panel.jsx';
import '../../src/app/globals.css';
import '../../src/app/workflow.css';

createRoot(document.getElementById('root')).render(<StudioErrorBoundary><Studio/></StudioErrorBoundary>);
