import base from './electron-builder.mjs';
export default {...base, appId:'com.thegoodside.studio', productName:'The Good Side Studio', directories:{...base.directories,output:'dist-installer/good-side'}, extraMetadata:{main:'desktop/main-good-side.mjs',productName:'The Good Side Studio'}, win:{...base.win,artifactName:'The Good Side Studio Setup ${version}.${ext}'}};
