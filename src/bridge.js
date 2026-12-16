(() => {
    const announce = () => window.dispatchEvent(new CustomEvent('pixelpast:root', {
        detail: chrome.runtime.getURL('/')
    }));
    window.addEventListener('pixelpast:ready', announce, {once:true});
    announce();
})();
