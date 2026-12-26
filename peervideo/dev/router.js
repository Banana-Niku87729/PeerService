export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url);
    return (pathname.startsWith("/peervideo") ? env.PEERVIDEO : env.PEERLINE).fetch(request);
  },
};
