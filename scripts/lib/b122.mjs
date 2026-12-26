export const ILLEGAL = [0, 10, 13, 45, 60];

export const FORBIDDEN = ["</script", "<!--", "-->", "<script", "\0", "\r", "\n"];

const ILLEGAL_INDEX = new Int8Array(128).fill(-1);
for (let i = 0; i < ILLEGAL.length; i++) ILLEGAL_INDEX[ILLEGAL[i]] = i;

export function encode(bytes) {
  const n = bytes.length;
  if (n === 0) return "";
  const totalBits = n * 8;
  const numChunks = Math.ceil(totalBits / 7);
  const chunks = new Uint8Array(numChunks);
  let bitPos = 0;
  for (let i = 0; i < numChunks; i++) {
    const byteIdx = bitPos >> 3;
    const bitOff = bitPos & 7;
    let val = (bytes[byteIdx] << bitOff) & 0xff;
    if (bitOff > 1 && byteIdx + 1 < n) val |= bytes[byteIdx + 1] >> (8 - bitOff);
    chunks[i] = val >> 1;
    bitPos += 7;
  }
  const out = [];
  let i = 0;
  while (i < numChunks) {
    const c = chunks[i];
    const idx = ILLEGAL_INDEX[c];
    if (idx < 0) {
      out.push(String.fromCharCode(c));
      i += 1;
    } else if (i + 1 < numChunks) {
      out.push(String.fromCharCode(0x0200 + (idx << 7) + chunks[i + 1]));
      i += 2;
    } else {
      out.push(String.fromCharCode(0x0200 + (5 << 7) + idx));
      i += 1;
    }
  }
  return out.join("");
}

export function decode(text) {
  const n = text.length;
  if (n === 0) return new Uint8Array(0);
  const out = [];
  let curByte = 0;
  let curBit = 0;
  function push7(v) {
    curByte = (curByte << 7) | v;
    curBit += 7;
    if (curBit >= 8) {
      curBit -= 8;
      out.push((curByte >> curBit) & 0xff);
    }
  }
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) {
      if (ILLEGAL_INDEX[c] >= 0) throw new Error(`b122: forbidden char ${c}`);
      push7(c);
    } else if (c >= 0x0200 && c < 0x0500) {
      const v = c - 0x0200;
      const tag = v >> 7;
      const p = v & 0x7f;
      if (tag < 5) {
        push7(ILLEGAL[tag]);
        push7(p);
      } else if (tag === 5 && i === n - 1 && p < 5) {
        push7(ILLEGAL[p]);
      } else {
        throw new Error("b122: bad escape");
      }
    } else {
      throw new Error("b122: bad character");
    }
  }
  if (curBit === 7) throw new Error("b122: bad trailing length");
  if (curBit > 0 && (curByte & ((1 << curBit) - 1)) !== 0) {
    throw new Error("b122: non-zero padding");
  }
  return new Uint8Array(out);
}

export const LOADER_DECODER = `
var FISH_B122_ILL=[0,10,13,45,60];
var FISH_B122_MAP=new Int8Array(128).fill(-1);
for(var bi=0;bi<FISH_B122_ILL.length;bi++)FISH_B122_MAP[FISH_B122_ILL[bi]]=bi;
function fishB122Decode(text){
  var n=text.length,out=[],cur=0,bits=0;
  if(!n)return new Uint8Array(0);
  function push(v){cur=(cur<<7)|v;bits+=7;if(bits>=8){bits-=8;out.push((cur>>bits)&255)}}
  for(var i=0;i<n;i++){
    var c=text.charCodeAt(i);
    if(c<128){if(FISH_B122_MAP[c]>=0)throw new Error("b122: forbidden char");push(c)}
    else if(c>=512&&c<1280){
      var v=c-512,t=v>>7,p=v&127;
      if(t<5){push(FISH_B122_ILL[t]);push(p)}
      else if(t===5&&i===n-1&&p<5)push(FISH_B122_ILL[p]);
      else throw new Error("b122: bad escape");
    }else throw new Error("b122: bad character");
  }
  if(bits===7)throw new Error("b122: bad trailing length");
  if(bits>0&&(cur&((1<<bits)-1))!==0)throw new Error("b122: non-zero padding");
  return new Uint8Array(out);
}
`;
