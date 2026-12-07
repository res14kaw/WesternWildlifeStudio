import {AbsoluteFill,Img,useCurrentFrame,useVideoConfig} from 'remotion';
import {timedBreakOpacity} from '../lib/timed-breaks.mjs';
import {publicUrl} from './visuals.jsx';

export function BrandOverlay({style}) {
  const {height}=useVideoConfig();
  if(!style?.titleText&&!style?.logoUrl) return null;
  const accent=/^#[a-f0-9]{6}$/i.test(style.accent)?style.accent:'#D6AD68';
  return <div style={{position:'absolute',top:'4%',right:'5%',maxWidth:'52%',display:'flex',alignItems:'center',
    gap:height*.012,padding:`${height*.008}px ${height*.014}px`,borderRadius:height*.007,
    color:'#fff',background:'rgba(10,20,17,.86)',borderBottom:`${Math.max(3,height*.003)}px solid ${accent}`,
    fontSize:height*.021,fontFamily:'Arial, sans-serif',fontWeight:700,textAlign:'right',zIndex:20}}>
    {style.logoUrl&&<Img src={publicUrl(style.logoUrl)} style={{height:height*.036,width:height*.052,objectFit:'contain'}}/>}
    {style.titleText&&<span>{style.titleText}</span>}
  </div>;
}

export function withBrand(Component) {
  return function BrandedComposition(props) {
    const frame=useCurrentFrame();
    const opacity=timedBreakOpacity(props.assets?.generatedAudio?.timedBreaks,frame);
    return <>
      <Component {...props}/>
      <BrandOverlay style={props.brandStyle??props.project?.brandStyle}/>
      {opacity>0&&<AbsoluteFill style={{backgroundColor:'#000',opacity,zIndex:100}}/>}
    </>;
  };
}
