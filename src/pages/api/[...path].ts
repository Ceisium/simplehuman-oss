import { env } from 'cloudflare:workers';
import { handleAPI } from '../../backend/http.mjs';
export const ALL = ({request}: {request:Request}) => handleAPI(request,env);
