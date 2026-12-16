export function productPhotoUrl(company:string,branch:string,product:string,size:'full'|'thumb'='thumb'){
  return `/api/products/photo?${new URLSearchParams({company,branch,product,size})}`;
}
