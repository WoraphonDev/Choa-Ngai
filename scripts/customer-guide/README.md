# คู่มือลูกค้า (public/guide)

หน้าคู่มือ `/guide/index.html` (ลิงก์จากหน้าช่วยเหลือ) สร้างจากสคริปต์ในโฟลเดอร์นี้ เมื่อหน้าจอของเว็บลูกค้าเปลี่ยน ให้ถ่ายภาพใหม่แล้วสร้างหน้าใหม่:

```
npm run dev -- --port 5192        # หรือ dev server ที่เปิดอยู่แล้ว
npm run api                       # เฉพาะภาพหน้าเข้าสู่ระบบ (signin)
node scripts/customer-guide/shoot.mjs          # ถ่ายทุกชุด หรือระบุชุด เช่น  main,tours,pkg
node scripts/customer-guide/make-images.mjs    # PNG → public/guide/img/*.webp
node scripts/customer-guide/build-guide.mjs    # เนื้อหา → public/guide/index.html
```

- เนื้อหาทุกบทอยู่ใน `build-guide.mjs` (PARTS, QUICK, ตารางแพ็กเกจและเงินคืน)
- ภาพถ่ายจาก Chrome แบบ headless ขนาดมือถือ 390×844 ใช้ข้อมูลเดโม (`?data=local`) ยกเว้นหน้าเข้าสู่ระบบที่ใช้ API จริงแบบอ่านอย่างเดียว
- กรอบสีน้ำเงินในภาพคือปุ่มที่ต้องกดในขั้นนั้น
