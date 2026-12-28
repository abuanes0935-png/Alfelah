FROM nginx:alpine
COPY index.html /usr/share/nginx/html/index.html
COPY manifest.webmanifest /usr/share/nginx/html/manifest.webmanifest
COPY app-icon.svg /usr/share/nginx/html/app-icon.svg
COPY sw.js /usr/share/nginx/html/sw.js
COPY favicon.svg /usr/share/nginx/html/favicon.svg
COPY robots.txt /usr/share/nginx/html/robots.txt
COPY sitemap.xml /usr/share/nginx/html/sitemap.xml
COPY llms.txt /usr/share/nginx/html/llms.txt
EXPOSE 80

COPY business-demo.html /usr/share/nginx/html/business-demo.html

COPY auth.html /usr/share/nginx/html/auth.html
COPY reset-password.html /usr/share/nginx/html/reset-password.html

COPY studio.html /usr/share/nginx/html/studio.html
