import base from './electron-builder.mjs';
export default {...base, appId:'com.westernwildlife.studio', productName:'Western Wildlife Studio', directories:{...base.directories,output:'dist-installer/wildlife'}, extraMetadata:{main:'desktop/main-wildlife.mjs',productName:'Western Wildlife Studio'}, win:{...base.win,artifactName:'Western Wildlife Studio Setup ${version}.${ext}'}};
