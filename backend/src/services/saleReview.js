// Ventas que quedan registradas pero que la docente tiene que mirar (orders.reviewReason). El aviso nunca deshace ni
// frena un cobro ya hecho: si el correo falla, la marca sigue visible en la pantalla de pedidos.
const { Course, User } = require('../models');
const { sendMail } = require('./mailService');
const templates = require('./emailTemplates');

async function notifySaleReview(order) {
  try {
    const course = await Course.findByPk(order.courseId);
    const teacher = course && await User.findByPk(course.teacherId);
    if (!teacher) return;
    await sendMail({
      to: teacher.email,
      ...templates.saleReview({
        teacherName: teacher.name, course, reason: order.reviewReason, amount: order.amount, currency: order.currency,
        buyerEmail: order.email, locale: teacher.locale
      })
    });
  } catch (error) {
    console.error(`Review email for order ${order.id} failed:`, error.message);
  }
}

module.exports = { notifySaleReview };
